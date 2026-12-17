// Local scan service: POST /scan { text, strict? } -> Report.
// Used by the OpenShell middleware adapter and the OpenClaw plugin.
// Binds 127.0.0.1 only.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Engine } from "./engine.ts";
import { RuleSet } from "./rules.ts";

export const MAX_BODY = 4 * 1024 * 1024;

export async function startServer(opts: { port: number; modelDir?: string; rules?: RuleSet }) {
  const engine = new Engine({ rules: opts.rules ?? RuleSet.defaultRules(), modelDir: opts.modelDir });

  const server = createServer(async (req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": typeof body === "string" ? "text/plain" : "application/json" });
      res.end(typeof body === "string" ? body : JSON.stringify(body));
    };
    if (req.method === "GET" && req.url === "/healthz") return send(200, "ok");
    if (req.method !== "POST" || req.url !== "/scan") return send(404, { error: "not found" });

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY) return send(413, { error: "body too large" });
      chunks.push(chunk);
    }
    let body: { text?: unknown; strict?: unknown };
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return send(400, { error: "invalid JSON" });
    }
    if (typeof body.text !== "string") return send(400, { error: "text must be a string" });
    send(200, await engine.scanText(body.text, { strict: body.strict === true }));
  });

  await new Promise<void>((resolve) => server.listen(opts.port, "127.0.0.1", resolve));
  return {
    port: (server.address() as AddressInfo).port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
