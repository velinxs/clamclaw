//! Fusewall scanning engine.
pub mod normalize;
pub mod rules;

pub use normalize::{Normalized, Note, normalize};
pub use rules::{Hit, Rule, RuleSet, Severity};
