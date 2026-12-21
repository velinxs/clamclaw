// OpenClaw plugin entry. All logic lives in plugin-core.ts.
import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { registerClamclaw, type PluginApiLike } from "./plugin-core.ts";

export default definePluginEntry({
  id: "clamclaw",
  name: "clamclaw",
  description: "Prompt-injection scanning for tool results, an action guard for risky tool calls, and a signed, encrypted agent mailbox.",
  register(api) {
    registerClamclaw(api as unknown as PluginApiLike);
  },
});
