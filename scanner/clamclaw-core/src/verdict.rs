//! Combines rule hits and the classifier score into one verdict.
//!
//! Rules are precise; the classifier catches paraphrases but also scores
//! instruction-heavy technical docs high (see docs/spike/FINDINGS.md,
//! "Classifier calibration"). So the classifier only runs in strict mode
//! (mail from outside), where it can flag alone and escalate Medium hits.

use crate::{Classifier, Hit, Note, RuleSet, Severity, T_BLOCK, normalize};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    Clean,
    Suspicious,
    Malicious,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Policy {
    /// Let a high classifier score alone mark text suspicious.
    pub strict: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct Report {
    pub verdict: Verdict,
    pub score: Option<f32>,
    pub hits: Vec<Hit>,
    pub notes: Vec<Note>,
}

pub struct Engine {
    pub rules: RuleSet,
    pub classifier: Option<Classifier>,
    pub policy: Policy,
}

impl Engine {
    pub fn scan_text(&self, text: &str) -> Report {
        let n = normalize(text);
        let hits = self.rules.scan(&n);
        let mut notes = n.notes.clone();

        // Default mode is rules-only: the classifier is noisy on technical docs
        // and slow on long files. Strict mode (mail) adds it.
        let classifier = self.classifier.as_ref().filter(|_| self.policy.strict);
        let score = match classifier {
            Some(c) => match c.score(&n.text) {
                Ok(s) => Some(s),
                Err(e) => {
                    notes.push(Note::ClassifierError(e.to_string()));
                    None
                }
            },
            None => None,
        };
        let model_high = score.is_some_and(|s| s >= T_BLOCK);
        let worst = hits.iter().map(|h| h.severity).max();

        let verdict = match worst {
            Some(Severity::High) => Verdict::Malicious,
            Some(Severity::Medium) if model_high => Verdict::Malicious,
            Some(Severity::Medium) => Verdict::Suspicious,
            _ if model_high && self.policy.strict => Verdict::Suspicious,
            _ => Verdict::Clean,
        };
        if model_high && verdict == Verdict::Clean {
            notes.push(Note::ClassifierFlag);
        }
        Report { verdict, score, hits, notes }
    }
}
