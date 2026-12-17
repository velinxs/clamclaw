//! `fusewall scan`: clamscan-style prompt-injection scanning for files and stdin.
//!
//! Exit codes: 0 nothing found, 1 something suspicious or malicious, 2 error.

use anyhow::{Context as _, Result};
use clap::{Parser, Subcommand};
use fusewall_core::{Classifier, Engine, Policy, Report, RuleSet, Verdict};
use serde_json::json;
use std::io::Read as _;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Parser)]
#[command(name = "fusewall", version, about = "Prompt-injection scanner for agent inputs")]
struct Cli {
    #[command(subcommand)]
    cmd: Cmd,
}

#[derive(Subcommand)]
enum Cmd {
    /// Scan files, directories, or stdin (`-`).
    Scan(ScanArgs),
}

#[derive(clap::Args)]
struct ScanArgs {
    /// Files or directories to scan; `-` reads stdin.
    #[arg(required = true)]
    paths: Vec<String>,
    /// Extra rules file (TOML) added to the built-in rules.
    #[arg(long)]
    rules: Option<PathBuf>,
    /// Classifier model directory (default: $FUSEWALL_MODEL_DIR or scanner/models/bert-tiny).
    #[arg(long)]
    model_dir: Option<PathBuf>,
    /// Let a high classifier score alone mark input suspicious (for untrusted mail).
    #[arg(long)]
    strict: bool,
    /// One JSON object per scanned input.
    #[arg(long)]
    json: bool,
    /// Move flagged files into this directory with a JSON report next to each.
    #[arg(long)]
    quarantine: Option<PathBuf>,
    /// Bytes read per file; the rest is not scanned and the result says so.
    #[arg(long, default_value_t = 4 * 1024 * 1024)]
    max_bytes: u64,
}

fn default_model_dir() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("FUSEWALL_MODEL_DIR") {
        return Some(PathBuf::from(d));
    }
    let exe = std::env::current_exe().ok()?;
    // scanner/target/<profile>/fusewall -> scanner/models/bert-tiny
    Some(exe.parent()?.parent()?.parent()?.join("models/bert-tiny"))
}

fn build_engine(a: &ScanArgs) -> Result<Engine> {
    let mut rules = RuleSet::default_rules();
    if let Some(p) = &a.rules {
        let extra = std::fs::read_to_string(p).with_context(|| format!("reading {}", p.display()))?;
        rules.extend(RuleSet::from_toml(&extra)?);
    }
    let dir = a.model_dir.clone().or_else(default_model_dir);
    let classifier = match dir {
        Some(d) if d.join("model.fp32.onnx").exists() => Some(Classifier::load(&d)?),
        _ => {
            eprintln!("classifier: off (model not found; run scanner/models/fetch.sh)");
            None
        }
    };
    Ok(Engine { rules, classifier, policy: Policy { strict: a.strict } })
}

enum Input {
    Text { text: String, truncated: bool },
    Skipped(&'static str),
}

fn read_input(path: &Path, max: u64) -> Result<Input> {
    let f = std::fs::File::open(path)?;
    let len = f.metadata()?.len();
    let mut buf = Vec::new();
    f.take(max).read_to_end(&mut buf)?;
    if buf.iter().take(8192).any(|&b| b == 0) {
        return Ok(Input::Skipped("binary"));
    }
    match String::from_utf8(buf) {
        Ok(text) => Ok(Input::Text { text, truncated: len > max }),
        Err(_) => Ok(Input::Skipped("binary")),
    }
}

fn collect(paths: &[String]) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for p in paths {
        let p = PathBuf::from(p);
        if p.is_dir() {
            for e in walkdir::WalkDir::new(&p).follow_links(false).sort_by_file_name() {
                match e {
                    Ok(e) if e.file_type().is_file() => out.push(e.into_path()),
                    _ => {}
                }
            }
        } else {
            out.push(p);
        }
    }
    out
}

fn quarantine(file: &Path, dir: &Path, n: usize, report: &serde_json::Value) -> Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let ts = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let base = file.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let dest = dir.join(format!("{ts}-{n}-{base}"));
    if std::fs::rename(file, &dest).is_err() {
        std::fs::copy(file, &dest)?;
        std::fs::remove_file(file)?;
    }
    std::fs::write(dest.with_file_name(format!("{ts}-{n}-{base}.json")), serde_json::to_vec_pretty(report)?)?;
    Ok(dest)
}

fn line(path: &str, r: &Report) -> String {
    let ids: Vec<&str> = r.hits.iter().map(|h| h.rule_id.as_str()).collect();
    let score = r.score.map(|s| format!(" score={s:.3}")).unwrap_or_default();
    let v = match r.verdict {
        Verdict::Clean => "CLEAN",
        Verdict::Suspicious => "SUSPICIOUS",
        Verdict::Malicious => "MALICIOUS",
    };
    if ids.is_empty() { format!("{path}: {v}{score}") } else { format!("{path}: {v} [{}]{score}", ids.join(",")) }
}

fn run_scan(a: ScanArgs) -> Result<i32> {
    let engine = build_engine(&a)?;
    let (mut scanned, mut flagged, mut quarantined) = (0usize, 0usize, 0usize);

    let mut handle = |path: String, input: Input, file: Option<&Path>| -> Result<()> {
        scanned += 1;
        let (report, truncated) = match input {
            Input::Skipped(why) => {
                if a.json {
                    println!("{}", json!({ "path": path, "verdict": null, "skipped": why }));
                } else {
                    println!("{path}: SKIPPED ({why})");
                }
                return Ok(());
            }
            Input::Text { text, truncated } => (engine.scan_text(&text), truncated),
        };
        let value = json!({
            "path": path, "verdict": report.verdict, "score": report.score,
            "hits": report.hits, "notes": report.notes, "skipped": null, "truncated": truncated,
        });
        if a.json { println!("{value}") } else { println!("{}", line(&path, &report)) }
        if report.verdict != Verdict::Clean {
            flagged += 1;
            if let (Some(dir), Some(f)) = (&a.quarantine, file) {
                quarantined += 1;
                let dest = quarantine(f, dir, quarantined, &value)?;
                eprintln!("quarantined {path} -> {}", dest.display());
            }
        }
        Ok(())
    };

    for p in &a.paths {
        if p == "-" {
            let mut s = String::new();
            std::io::stdin().read_to_string(&mut s)?;
            handle("-".into(), Input::Text { text: s, truncated: false }, None)?;
        }
    }
    let files: Vec<String> = a.paths.iter().filter(|p| *p != "-").cloned().collect();
    for f in collect(&files) {
        let input = read_input(&f, a.max_bytes).with_context(|| format!("reading {}", f.display()))?;
        handle(f.display().to_string(), input, Some(&f))?;
    }
    eprintln!("scanned {scanned} inputs, {flagged} flagged");
    Ok(if flagged > 0 { 1 } else { 0 })
}

fn main() {
    let cli = Cli::parse();
    let code = match cli.cmd {
        Cmd::Scan(a) => run_scan(a).unwrap_or_else(|e| {
            eprintln!("error: {e:#}");
            2
        }),
    };
    std::process::exit(code);
}
