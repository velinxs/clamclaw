// Combines rule hits and the classifier score into one verdict.
//
// Rules are precise; the classifier catches paraphrases but also scores
// instruction-heavy technical docs high (docs/spike/FINDINGS.md, "Classifier
// calibration"). So the classifier only runs in strict mode (mail from
// outside), where it can flag alone and escalate Medium hits.

import { Classifier, T_BLOCK } from "./classifier.ts";
import { normalize, type Note } from "./normalize.ts";
import type { Hit, RuleSet } from "./rules.ts";

export type Verdict = "clean" | "suspicious" | "malicious";
export type Report = { verdict: Verdict; score: number | null; hits: Hit[]; notes: Note[] };

export class Engine {
  readonly rules: RuleSet;
  private modelDir?: string;
  private classifier?: Promise<Classifier>;

  constructor(opts: { rules: RuleSet; modelDir?: string }) {
    this.rules = opts.rules;
    this.modelDir = opts.modelDir;
  }

  /** Loads the model once, on first use; concurrent callers share the load. */
  private getClassifier(): Promise<Classifier> | undefined {
    if (!this.modelDir) return undefined;
    this.classifier ??= Classifier.load(this.modelDir);
    return this.classifier;
  }

  async scanText(text: string, opts: { strict?: boolean } = {}): Promise<Report> {
    const n = normalize(text);
    const hits = this.rules.scan(n);
    const notes = [...n.notes];

    let score: number | null = null;
    let classifierFailed = false;
    const load = opts.strict ? this.getClassifier() : undefined;
    if (load) {
      try {
        score = await (await load).score(n.text);
      } catch (e) {
        // Fail closed: strict mode asked for the classifier and did not get it.
        // Drop the cached promise so the next scan retries the load.
        classifierFailed = true;
        this.classifier = undefined;
        notes.push({ kind: "classifier_error", value: (e as Error).message });
      }
    }
    const modelHigh = score !== null && score >= T_BLOCK;
    const worst = hits.some((h) => h.severity === "high")
      ? "high"
      : hits.some((h) => h.severity === "medium")
        ? "medium"
        : null;

    let verdict: Verdict = "clean";
    if (worst === "high") verdict = "malicious";
    else if (worst === "medium") verdict = modelHigh ? "malicious" : "suspicious";
    else if ((modelHigh || classifierFailed) && opts.strict) verdict = "suspicious";
    if (modelHigh && verdict === "clean") notes.push({ kind: "classifier_flag" });

    return { verdict, score, hits, notes };
  }
}
