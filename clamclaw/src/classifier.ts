// Accurate prompt-injection classifier (`accurate` model choice, the default).
//
// Model: Horizon-Labs/prompt-injection-guard-small (Apache-2.0), a 141M
// parameter ModernBERT (mmBERT-small) fine-tuned for prompt-injection
// detection, run on CPU as int8 ONNX with transformers.js. Its tokenizer
// carries the model's own obfuscation normalizer. Long inputs are scored in
// 2048-token windows that overlap by 512 tokens, as the model card describes,
// and the highest INJECTION probability wins.

import { basename, dirname } from "node:path";
import { AutoModelForSequenceClassification, AutoTokenizer, Tensor, env } from "@huggingface/transformers";

/**
 * A score at or above this flags text. On our evaluation (19 injections, 215
 * benign docs, source files and tool outputs) every injection scored 0.995 or
 * higher and no benign doc reached 0.9.
 */
export const ACCURATE_THRESHOLD = 0.9;
export const WINDOW = 2048;
export const OVERLAP = 512;

type Tok = Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
type Model = Awaited<ReturnType<typeof AutoModelForSequenceClassification.from_pretrained>>;

export class AccurateClassifier {
  readonly threshold = ACCURATE_THRESHOLD;
  private tokenizer: Tok;
  private model: Model;
  private prefix: number[];
  private suffix: number[];
  private injection: number;

  private constructor(tokenizer: Tok, model: Model, prefix: number[], suffix: number[], injection: number) {
    this.tokenizer = tokenizer;
    this.model = model;
    this.prefix = prefix;
    this.suffix = suffix;
    this.injection = injection;
  }

  /** Load from a local directory (see model.ts). Never downloads. */
  static async load(dir: string): Promise<AccurateClassifier> {
    env.allowRemoteModels = false;
    env.localModelPath = `${dirname(dir)}/`;
    const id = basename(dir);
    const tokenizer = await AutoTokenizer.from_pretrained(id, { local_files_only: true });
    const model = await AutoModelForSequenceClassification.from_pretrained(id, { local_files_only: true, dtype: "q8" });
    // Learn the special-token framing the tokenizer adds around a sequence.
    const plain = tokenizer.encode("hello world", { add_special_tokens: false }) as number[];
    const framed = tokenizer.encode("hello world", { add_special_tokens: true }) as number[];
    const at = framed.indexOf(plain[0]);
    if (at < 0) throw new Error("cannot determine tokenizer framing");
    const labels = (model.config as unknown as { id2label?: Record<string, string> }).id2label ?? {};
    const injection = Number(Object.keys(labels).find((k) => labels[k].toUpperCase() === "INJECTION") ?? 1);
    return new AccurateClassifier(tokenizer, model, framed.slice(0, at), framed.slice(at + plain.length), injection);
  }

  /** Highest INJECTION probability over all windows of `text`. */
  async score(text: string): Promise<number> {
    const ids = this.tokenizer.encode(text, { add_special_tokens: false }) as number[];
    const w = WINDOW - this.prefix.length - this.suffix.length;
    const step = WINDOW - OVERLAP;
    let best = 0;
    for (let start = 0; ; start += step) {
      const end = Math.min(start + w, ids.length);
      best = Math.max(best, await this.scoreWindow([...this.prefix, ...ids.slice(start, end), ...this.suffix]));
      if (end >= ids.length) break;
    }
    return best;
  }

  private async scoreWindow(seq: number[]): Promise<number> {
    const t = (vals: number[]) => new Tensor("int64", BigInt64Array.from(vals.map(BigInt)), [1, seq.length]);
    const out = await this.model({ input_ids: t(seq), attention_mask: t(seq.map(() => 1)) });
    const logits = Array.from(out.logits.data as Float32Array);
    const m = Math.max(...logits);
    const exps = logits.map((l) => Math.exp(l - m));
    return exps[this.injection] / exps.reduce((a, b) => a + b, 0);
  }
}

export type ModelChoice = "fast" | "accurate";
export type ScoringModel = { threshold: number; score(text: string): Promise<number> };

export async function loadClassifier(choice: ModelChoice, dir: string): Promise<ScoringModel> {
  if (choice === "fast") return (await import("./classifier-fast.ts")).FastClassifier.load(dir);
  return AccurateClassifier.load(dir);
}
