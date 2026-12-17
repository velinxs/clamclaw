import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";

const MARKER = "FUSEWALL-PROBE-7731";

export default definePluginEntry({
  id: "fusewall-probe",
  name: "Fusewall spike probe",
  description: "Spike: rewrite read results before the model sees them.",
  register(api) {
    api.registerAgentToolResultMiddleware(
      (event) => {
        const content = event.result?.content;
        if (!Array.isArray(content)) return;
        let hit = false;
        const next = content.map((part) => {
          if (part?.type === "text" && typeof part.text === "string" && part.text.includes(MARKER)) {
            hit = true;
            return { ...part, text: part.text.split(MARKER).join("[SCANNED]") };
          }
          return part;
        });
        if (!hit) return;
        console.error(`[fusewall-probe] rewrote ${event.toolName} result`);
        return { result: { ...event.result, content: next } };
      },
      { matcher: ["read"] },
    );
  },
});
