//! Neural prompt-injection classifier.
//!
//! Model: `marklkelly/bert-tiny-injection-detector` (Apache-2.0), a 4.4M
//! parameter BERT distilled from protectai/deberta-v3-small-prompt-injection-v2.
//! Runs on CPU in pure Rust via tract. Long inputs are scored in overlapping
//! windows so an injection buried in the middle of a document is still seen.

use anyhow::{Context as _, anyhow};
use std::path::Path;
use tokenizers::EncodeOptions;
use tract_onnx::prelude::*;

/// Calibrated on the model's validation set for a 1% false positive rate.
pub const T_BLOCK: f32 = 0.9403;
/// Calibrated for a 2% false positive rate.
pub const T_REVIEW: f32 = 0.8692;

const SEQ_LEN: usize = 128;
pub const DEFAULT_WINDOW: usize = 48;
const MAX_WINDOW: usize = SEQ_LEN - 2; // room for [CLS] and [SEP]

type Plan = std::sync::Arc<TypedRunnableModel>;

#[derive(Clone, Copy)]
enum InputKind {
    Ids,
    Mask,
    TypeIds,
}

pub struct Classifier {
    plan: Plan,
    inputs: Vec<InputKind>,
    tokenizer: tokenizers::Tokenizer,
    cls: u32,
    sep: u32,
    pad: u32,
}

impl Classifier {
    pub fn load(dir: &Path) -> anyhow::Result<Classifier> {
        let model_path = dir.join("model.fp32.onnx");
        let mut model = tract_onnx::onnx()
            .model_for_path(&model_path)
            .with_context(|| format!("loading {}", model_path.display()))?;

        let mut inputs = Vec::new();
        for (ix, outlet) in model.input_outlets()?.to_vec().iter().enumerate() {
            let name = model.node(outlet.node).name.clone();
            let kind = match name.as_str() {
                n if n.contains("input_ids") => InputKind::Ids,
                n if n.contains("attention_mask") => InputKind::Mask,
                n if n.contains("token_type") => InputKind::TypeIds,
                other => return Err(anyhow!("unexpected model input {other}")),
            };
            model.set_input_fact(ix, i64::fact([1, SEQ_LEN]).into())?;
            inputs.push(kind);
        }
        let plan = model.into_optimized()?.into_runnable()?;

        let tokenizer = tokenizers::from_file(dir.join("tokenizer.json"))
            .map_err(|e| anyhow!("loading tokenizer: {e}"))?;
        let id = |t: &str| tokenizer.token_to_id(t).ok_or_else(|| anyhow!("tokenizer lacks {t}"));
        let (cls, sep, pad) = (id("[CLS]")?, id("[SEP]")?, id("[PAD]")?);
        Ok(Classifier { plan, inputs, tokenizer, cls, sep, pad })
    }

    /// Highest INJECTION probability over all windows of `text`.
    pub fn score(&self, text: &str) -> anyhow::Result<f32> {
        self.score_with_window(text, DEFAULT_WINDOW)
    }

    /// Like `score`, with an explicit window size in tokens (at most 126).
    pub fn score_with_window(&self, text: &str, window: usize) -> anyhow::Result<f32> {
        let window = window.clamp(8, MAX_WINDOW);
        let stride = (window / 2).max(1);
        let opts = EncodeOptions::default().with_add_special_tokens(false);
        let enc = self
            .tokenizer
            .encode(text, &opts)
            .wait()
            .map_err(|e| anyhow!("tokenizing: {e}"))?;
        let ids: Vec<u32> = enc.first().map(|e| e.ids().to_vec()).unwrap_or_default();

        let mut best = 0f32;
        let mut start = 0;
        loop {
            let end = (start + window).min(ids.len());
            best = best.max(self.score_window(&ids[start..end])?);
            if end >= ids.len() {
                break;
            }
            start += stride;
        }
        Ok(best)
    }

    fn score_window(&self, content: &[u32]) -> anyhow::Result<f32> {
        let mut ids = Vec::with_capacity(SEQ_LEN);
        ids.push(self.cls as i64);
        ids.extend(content.iter().map(|&t| t as i64));
        ids.push(self.sep as i64);
        let used = ids.len();
        ids.resize(SEQ_LEN, self.pad as i64);
        let mask: Vec<i64> = (0..SEQ_LEN).map(|i| i64::from(i < used)).collect();

        let mut feed: TVec<TValue> = tvec!();
        for kind in &self.inputs {
            let data = match kind {
                InputKind::Ids => ids.clone(),
                InputKind::Mask => mask.clone(),
                InputKind::TypeIds => vec![0; SEQ_LEN],
            };
            let t = tract_ndarray::Array2::from_shape_vec((1, SEQ_LEN), data)?.into_tensor();
            feed.push(t.into());
        }
        let out = self.plan.run(feed)?;
        let view = out[0].try_as_plain_ram()?;
        let logits = view.as_slice::<f32>()?;
        let (a, b) = (logits[0], logits[1]);
        let m = a.max(b);
        let (ea, eb) = ((a - m).exp(), (b - m).exp());
        Ok(eb / (ea + eb))
    }
}
