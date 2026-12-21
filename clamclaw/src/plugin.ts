// OpenClaw plugin entry. All logic lives in plugin-core.ts.
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { registerClamclaw, type PluginApiLike } from "./plugin-core.ts";

export default definePluginEntry({
  id: "clamclaw",
  name: "clamclaw",
  description: "Secure agent-to-agent mail for OpenClaw, guarded by NVIDIA OpenShell, with prompt-injection scanning of mail and tool results and an action guard for risky tool calls.",
  register(api) {
    registerClamclaw(api as unknown as PluginApiLike);
  },
});
