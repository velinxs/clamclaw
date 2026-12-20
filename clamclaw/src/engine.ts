// Combines rule hits and the classifier score into one verdict.
//
// Rules are precise on known patterns; the classifier catches paraphrases.
// classifier: "off" runs rules only; "optional" adds the classifier when its
// model is available (tool results); "required" fails closed when it is not
// (mail from unknown senders, `scan --strict`). A classifier hit alone gives
// "suspicious"; with a Medium rule hit it gives "malicious".

import { loadClassifier, type ModelChoice, type ScoringModel } from "./classifier.ts";
import { isPresent, modelFor } from "./model.ts";
import { normalize, type Note } from "./normalize.ts";
import { RuleSet, type Hit } from "./rules.ts";

export type Verdict = "clean" | "suspicious" | "malicious";
export type Report = { verdict: Verdict; score: number | null; hits: Hit[]; notes: Note[] };

export class Engine {
  readonly rules: RuleSet;
  readonly model: ModelChoice;
  private modelDir?: string;
  private fallback?: { model: ModelChoice; modelDir: string };
  private loaded = new Map<ModelChoice, Promise<ScoringModel>>();

  /**
   * `model`/`modelDir` is the preferred classifier. `fallback` is used while
   * the preferred model's files are missing (the accurate model is
   * downloaded on first use; the fast one ships in the package).
   */
  constructor(opts: { rules: RuleSet; modelDir?: string; model?: ModelChoice; fallback?: { model: ModelChoice; modelDir: string } }) {
    this.rules = opts.rules;
    this.modelDir = opts.modelDir;
    this.model = opts.model ?? "accurate";
    this.fallback = opts.fallback;
  }

  /** The classifier scans would use right now, if any. */
  activeModel(): ModelChoice | undefined {
    if (this.modelDir && isPresent(this.model, this.modelDir)) return this.model;
    if (this.fallback && isPresent(this.fallback.model, this.fallback.modelDir)) return this.fallback.model;
    // A directory that exists but fails the presence check is still tried, so
    // a broken model fails loudly instead of silently turning scanning off.
    return this.modelDir ? this.model : undefined;
  }

  /** Loads each model once, on first use; concurrent callers share the load. */
  private getClassifier(choice: ModelChoice): Promise<ScoringModel> {
    const dir = choice === this.model ? this.modelDir! : this.fallback!.modelDir;
    let p = this.loaded.get(choice);
    if (!p) { p = loadClassifier(choice, dir); this.loaded.set(choice, p); }
    return p;
  }

  /**
   * `onlyModels` limits which classifiers may run: tool results pass
   * ["accurate"] because the fast model flags ordinary docs.
   */
  async scanText(text: string, opts: { strict?: boolean; classifier?: "off" | "optional" | "required"; maxClassifierChars?: number; onlyModels?: ModelChoice[] } = {}): Promise<Report> {
    const mode = opts.classifier ?? (opts.strict ? "required" : "off");
    const active = mode !== "off" ? this.activeModel() : undefined;
    const usable = active && (!opts.onlyModels || opts.onlyModels.includes(active)) ? active : undefined;
    const n = normalize(text);
    const hits = this.rules.scan(n);
    const notes = [...n.notes];

    let score: number | null = null;
    let threshold = 1;
    let classifierFailed = false;
    const load = usable ? this.getClassifier(usable) : undefined;
    if (load) {
      try {
        const cap = opts.maxClassifierChars;
        const c = await load;
        threshold = c.threshold;
        score = await c.score(cap && n.text.length > cap ? n.text.slice(0, cap) : n.text);
      } catch (e) {
        // Drop the cached promise so the next scan retries the load (the model
        // may still be downloading). Required mode fails closed below.
        classifierFailed = true;
        this.loaded.delete(usable!);
        notes.push({ kind: "classifier_error", value: (e as Error).message });
      }
    } else if (mode === "required") {
      classifierFailed = true;
      notes.push({ kind: "classifier_error", value: "no classifier model configured" });
    }
    const modelHigh = score !== null && score >= threshold;
    const worst = hits.some((h) => h.severity === "high")
      ? "high"
      : hits.some((h) => h.severity === "medium")
        ? "medium"
        : null;

    let verdict: Verdict = "clean";
    if (worst === "high") verdict = "malicious";
    else if (worst === "medium") verdict = modelHigh ? "malicious" : "suspicious";
    else if (modelHigh || (classifierFailed && mode === "required")) verdict = "suspicious";
    if (modelHigh && verdict === "clean") notes.push({ kind: "classifier_flag" });

    return { verdict, score, hits, notes };
  }
}

/**
 * The engine for a model choice. "accurate" falls back to the fast model,
 * which ships in the package, until the accurate model has been downloaded.
 */
export function engineFor(choice: ModelChoice = "accurate", opts: { rules?: RuleSet; modelDir?: string } = {}): Engine {
  const rules = opts.rules ?? RuleSet.defaultRules();
  const fast = modelFor("fast");
  if (choice === "fast") return new Engine({ rules, model: "fast", modelDir: opts.modelDir ?? (fast.present ? fast.dir : undefined) });
  return new Engine({ rules, model: "accurate", modelDir: opts.modelDir ?? modelFor("accurate").dir,
    fallback: fast.present ? { model: "fast", modelDir: fast.dir } : undefined });
}
