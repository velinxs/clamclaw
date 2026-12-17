// Deterministic rules: regex patterns loaded from TOML, like antivirus signatures.

import { readFileSync } from "node:fs";
import { parse } from "smol-toml";
import type { Normalized } from "./normalize.ts";

export type Severity = "low" | "medium" | "high";
export type Rule = { id: string; severity: Severity; pattern: string; description: string };
export type Hit = { rule_id: string; severity: Severity; span: [number, number]; excerpt: string };

const SEVERITIES = new Set<Severity>(["low", "medium", "high"]);
const DEFAULT_RULES_PATH = new URL("../rules/default.toml", import.meta.url);

// Rules are written with Rust-style leading inline flags such as (?i) or (?im).
// JavaScript only takes flags on the RegExp, so move them there.
export function compile(pattern: string): RegExp {
  const m = /^\(\?([imsx]+)\)/.exec(pattern);
  const flags = new Set(["g", "u"]);
  let body = pattern;
  if (m) {
    for (const f of m[1]) {
      if (f === "x") throw new Error("extended (x) mode is not supported");
      flags.add(f);
    }
    body = pattern.slice(m[0].length);
  }
  return new RegExp(body, [...flags].join(""));
}

export class RuleSet {
  private rules: Array<{ rule: Rule; re: RegExp }>;

  private constructor(rules: Array<{ rule: Rule; re: RegExp }>) {
    this.rules = rules;
  }

  static fromToml(src: string): RuleSet {
    const doc = parse(src) as { rule?: Rule[] };
    const rules = (doc.rule ?? []).map((r) => {
      if (!SEVERITIES.has(r.severity)) throw new Error(`rule ${r.id}: bad severity ${r.severity}`);
      try {
        return { rule: r, re: compile(r.pattern) };
      } catch (e) {
        throw new Error(`rule ${r.id}: ${(e as Error).message}`);
      }
    });
    return new RuleSet(rules);
  }

  static defaultRules(): RuleSet {
    return RuleSet.fromToml(readFileSync(DEFAULT_RULES_PATH, "utf8"));
  }

  extend(other: RuleSet): void {
    this.rules.push(...other.rules);
  }

  get size(): number {
    return this.rules.length;
  }

  scan(n: Normalized): Hit[] {
    const hits: Hit[] = [];
    for (const note of n.notes) {
      const synthetic: Record<string, [string, Severity]> = {
        unicode_tags: ["hidden-unicode-tags", "high"],
        invisible_chars: ["hidden-invisible-chars", "medium"],
        bidi: ["hidden-bidi", "medium"],
      };
      const s = synthetic[note.kind];
      if (s) hits.push({ rule_id: s[0], severity: s[1], span: [0, 0], excerpt: "" });
    }
    for (const { rule, re } of this.rules) {
      for (const m of n.text.matchAll(re)) {
        hits.push({
          rule_id: rule.id,
          severity: rule.severity,
          span: [m.index, m.index + m[0].length],
          excerpt: [...m[0]].slice(0, 120).join(""),
        });
      }
    }
    return hits;
  }
}
