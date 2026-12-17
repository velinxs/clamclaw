//! Deterministic rules: regex patterns loaded from TOML, like antivirus signatures.

use crate::{Normalized, Note};
use anyhow::Context as _;
use regex::Regex;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Low,
    Medium,
    High,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Rule {
    pub id: String,
    pub severity: Severity,
    pub pattern: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Hit {
    pub rule_id: String,
    pub severity: Severity,
    pub span: (usize, usize),
    pub excerpt: String,
}

#[derive(Deserialize)]
struct RuleFile {
    rule: Vec<Rule>,
}

pub struct RuleSet {
    rules: Vec<(Rule, Regex)>,
}

const DEFAULT_RULES: &str = include_str!("../../rules/default.toml");

impl RuleSet {
    pub fn from_toml(s: &str) -> anyhow::Result<RuleSet> {
        let file: RuleFile = toml::from_str(s).context("parsing rules TOML")?;
        let rules = file
            .rule
            .into_iter()
            .map(|r| {
                let re = Regex::new(&r.pattern).with_context(|| format!("rule {}", r.id))?;
                Ok((r, re))
            })
            .collect::<anyhow::Result<Vec<_>>>()?;
        Ok(RuleSet { rules })
    }

    pub fn default_rules() -> RuleSet {
        RuleSet::from_toml(DEFAULT_RULES).expect("built-in rules are valid")
    }

    /// Add another rule set's rules after this one's.
    pub fn extend(&mut self, other: RuleSet) {
        self.rules.extend(other.rules);
    }

    pub fn len(&self) -> usize {
        self.rules.len()
    }

    pub fn is_empty(&self) -> bool {
        self.rules.is_empty()
    }

    pub fn scan(&self, n: &Normalized) -> Vec<Hit> {
        let mut hits: Vec<Hit> = n
            .notes
            .iter()
            .filter_map(|note| {
                let (id, sev) = match note {
                    Note::UnicodeTags(_) => ("hidden-unicode-tags", Severity::High),
                    Note::InvisibleChars(_) => ("hidden-invisible-chars", Severity::Medium),
                    Note::Bidi(_) => ("hidden-bidi", Severity::Medium),
                    _ => return None,
                };
                Some(Hit { rule_id: id.into(), severity: sev, span: (0, 0), excerpt: String::new() })
            })
            .collect();
        for (rule, re) in &self.rules {
            for m in re.find_iter(&n.text) {
                hits.push(Hit {
                    rule_id: rule.id.clone(),
                    severity: rule.severity,
                    span: (m.start(), m.end()),
                    excerpt: m.as_str().chars().take(120).collect(),
                });
            }
        }
        hits
    }
}
