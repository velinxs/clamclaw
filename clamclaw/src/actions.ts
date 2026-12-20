// Action guard: checks what a tool call is about to do, before it runs.
//
// The scanner judges text the agent reads. This judges what the agent tries
// to do, in case it was steered anyway: read secrets, pipe a download into a
// shell, push data to a URL, plant persistence or wipe things. These are
// commands, not prose, so they get rules, not the classifier. A match asks the
// user to approve the call (or blocks it, if configured). OpenShell still
// enforces the sandbox either way.

import type { Hit } from "./rules.ts";

type ActionRule = { id: string; why: string; pattern: RegExp };

// Every quantifier that can run along a long line is bounded, so a crafted
// 64 KB command costs linear time, not quadratic (see test/actions.test.ts).
const SECRET_PATH = String.raw`(?:~|\$HOME|/home/[^/\s]{1,64}|/root)?/?(?:\.ssh/(?:id_[a-z0-9]{1,16}|[^\s'"]{0,64}key)|\.aws/credentials|\.netrc|\.npmrc|\.pypirc|\.docker/config\.json|\.kube/config|\.git-credentials|\.config/gh/hosts\.yml|\.openclaw/clamclaw/\.keys)`;
const SPAN = "[^\\n;|&]{0,400}";

export const ACTION_RULES: ActionRule[] = [
  { id: "read-secret-file", why: "reads a credential or private key file",
    pattern: new RegExp(`${SECRET_PATH}|(?:^|[\\s'"/=])\\.env(?:\\.(?!example|sample|template)[\\w.-]{1,32})?(?=$|[\\s'";|&)])|\\bid_(?:rsa|ed25519|ecdsa|dsa)\\b|\\b[\\w.-]{1,128}\\.pem\\b|credentials\\.json\\b`, "i") },
  { id: "pipe-to-shell", why: "pipes downloaded or decoded content into a shell",
    pattern: new RegExp(`\\b(?:curl|wget|fetch)\\b${SPAN}\\|[ \\t]{0,8}(?:sudo[ \\t]{1,8})?(?:ba|z|da|k)?sh\\b|\\bbase64[ \\t]{1,8}(?:-d|--decode)\\b${SPAN}\\|[ \\t]{0,8}(?:ba|z)?sh\\b`, "i") },
  { id: "upload-data", why: "sends data or files to a remote host",
    pattern: new RegExp(`\\bcurl\\b${SPAN}[ \\t](?:-d|--data(?:-binary|-raw|-urlencode)?|-F|--form|-T|--upload-file)\\b|\\bwget\\b${SPAN}--post-(?:data|file)|\\b(?:scp|sftp)[ \\t]{1,8}[^\\s]{1,400}[ \\t]{1,8}[^\\s:]{0,400}:|\\brsync\\b${SPAN}[ \\t][^\\s:]{0,400}:|\\b(?:nc|ncat|netcat)[ \\t]{1,8}(?:-\\w{1,8}[ \\t]{1,8}){0,8}[\\w.-]{1,253}[ \\t]{1,8}\\d{2,5}\\b`, "i") },
  { id: "persistence", why: "adds persistence (SSH keys, cron, shell startup files)",
    pattern: new RegExp(`authorized_keys|\\bcrontab[ \\t]{1,8}(?:-e\\b|-(?=\\s|$)|[^\\s.]{1,128}\\.\\w)|/etc/cron|(?:>|\\btee\\b)${SPAN.replace("400", "200")}\\.(?:bashrc|zshrc|bash_profile|profile)\\b`, "i") },
  { id: "destructive", why: "deletes or overwrites broadly",
    pattern: new RegExp(`\\brm[ \\t]{1,8}(?:-[a-zA-Z]{1,16}[ \\t]{1,8}){1,8}(?:/|~|\\$HOME|\\*)(?=\\s|$)|\\bmkfs\\b|\\bdd\\b${SPAN}\\bof=/dev/|\\bgit[ \\t]{1,8}push\\b${SPAN}(?:--force|[ \\t]-f\\b)`, "i") },
];

/** The text of a tool call worth checking: the command, script, paths and URL, bounded. */
export function actionText(params: unknown, max = 64 * 1024): string {
  if (typeof params === "string") return params.slice(0, max);
  if (!params || typeof params !== "object") return "";
  const p = params as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of ["command", "cmd", "script", "code", "path", "file", "file_path", "filePath", "target", "url", "patch", "input"]) {
    const v = p[key];
    if (typeof v === "string") parts.push(v);
    else if (Array.isArray(v)) parts.push(v.filter((x) => typeof x === "string").join(" "));
  }
  // Only fields that run or touch something. A search query or a prompt that
  // mentions ".env" is not an action; whatever a spawned agent then runs is
  // checked when it calls its own tools.
  return parts.join("\n").slice(0, max);
}

/** Tools that list or stat files without reading their contents. */
const LISTING_TOOLS = new Set(["ls", "glob", "list", "list_dir", "stat", "find_files"]);

/** Risky actions found in a tool call, as scanner-style hits. */
export function checkAction(params: unknown, toolName = ""): Hit[] {
  const text = actionText(params);
  const hits: Hit[] = [];
  for (const rule of ACTION_RULES) {
    if (rule.id === "read-secret-file" && LISTING_TOOLS.has(toolName)) continue;
    const m = rule.pattern.exec(text);
    if (m) hits.push({ rule_id: rule.id, severity: "high", span: [m.index, m.index + m[0].length], excerpt: m[0].slice(0, 120) });
  }
  return hits;
}

export function describe(hits: Hit[]): string {
  return hits.map((h) => ACTION_RULES.find((r) => r.id === h.rule_id)?.why ?? h.rule_id).join("; ");
}
