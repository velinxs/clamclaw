//! Fusewall scanning engine.
pub mod normalize;
pub mod rules;
pub mod classifier;
pub mod verdict;

pub use normalize::{Normalized, Note, normalize};
pub use rules::{Hit, Rule, RuleSet, Severity};
pub use classifier::{Classifier, T_BLOCK, T_REVIEW};
pub use verdict::{Engine, Policy, Report, Verdict};
