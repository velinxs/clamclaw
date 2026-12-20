// Fast prompt-injection classifier (`fast` model choice).
//
// Model: marklkelly/bert-tiny-injection-detector (Apache-2.0), a 4.4M parameter
// BERT distilled from protectai/deberta-v3-small-prompt-injection-v2, run on CPU
// with transformers.js. Long inputs are scored in overlapping 48-token windows
// so an injection buried in the middle of a document is still seen.

import { basename, dirname } from "node:path";
import { AutoModelForSequenceClassification, AutoTokenizer, Tensor, env } from "@huggingface/transformers";

/** Calibrated on the model's validation set for a 1% false positive rate. */
export const FAST_THRESHOLD = 0.9403;
/** Calibrated for a 2% false positive rate. */
export const FAST_REVIEW = 0.8692;
export const DEFAULT_WINDOW = 48;
const SEQ_LEN = 128; // fixed input shape of the ONNX graph
const MAX_WINDOW = SEQ_LEN - 2; // room for [CLS] and [SEP]

type Tok = Awaited<ReturnType<typeof AutoTokenizer.from_pretrained>>;
type Model = Awaited<ReturnType<typeof AutoModelForSequenceClassification.from_pretrained>>;

export class FastClassifier {
  readonly threshold = FAST_THRESHOLD;
  private tokenizer: Tok;
  private model: Model;
  private cls: number;
  private sep: number;
  private pad: number;

  private constructor(tokenizer: Tok, model: Model, cls: number, sep: number, pad: number) {
    this.tokenizer = tokenizer;
    this.model = model;
    this.cls = cls;
    this.sep = sep;
    this.pad = pad;
  }

  /** Load from a local directory laid out by models/fetch.sh. Never downloads. */
  static async load(dir: string): Promise<FastClassifier> {
    env.allowRemoteModels = false;
    env.localModelPath = `${dirname(dir)}/`;
    const id = basename(dir);
    const tokenizer = await AutoTokenizer.from_pretrained(id, { local_files_only: true });
    const model = await AutoModelForSequenceClassification.from_pretrained(id, {
      local_files_only: true,
      dtype: "fp32",
    });
    const [cls, sep, pad] = tokenizer.convert_tokens_to_ids(["[CLS]", "[SEP]", "[PAD]"]) as number[];
    if (cls == null || sep == null || pad == null) throw new Error("tokenizer lacks [CLS]/[SEP]/[PAD]");
    return new FastClassifier(tokenizer, model, cls, sep, pad);
  }

  /** Highest INJECTION probability over all windows of `text`. */
  async score(text: string, window = DEFAULT_WINDOW): Promise<number> {
    const w = Math.min(Math.max(window, 8), MAX_WINDOW);
    const stride = Math.max(1, Math.floor(w / 2));
    const ids: number[] = this.tokenizer.encode(text, { add_special_tokens: false });
    let best = 0;
    for (let start = 0; ; start += stride) {
      const end = Math.min(start + w, ids.length);
      best = Math.max(best, await this.scoreWindow(ids.slice(start, end)));
      if (end >= ids.length) break;
    }
    return best;
  }

  private async scoreWindow(content: number[]): Promise<number> {
    const seq = [this.cls, ...content, this.sep];
    const used = seq.length;
    while (seq.length < SEQ_LEN) seq.push(this.pad);
    const mask = seq.map((_, i) => (i < used ? 1 : 0));
    const t = (vals: number[]) => new Tensor("int64", BigInt64Array.from(vals.map(BigInt)), [1, SEQ_LEN]);
    const out = await this.model({
      input_ids: t(seq),
      attention_mask: t(mask),
      token_type_ids: t(seq.map(() => 0)),
    });
    const [a, b] = out.logits.data as Float32Array;
    const m = Math.max(a, b);
    const ea = Math.exp(a - m);
    const eb = Math.exp(b - m);
    return eb / (ea + eb);
  }
}
