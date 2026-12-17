// Minimal type shim: openclaw is a peer dependency linked by `openclaw plugins install`.
declare module "openclaw/plugin-sdk/plugin-entry" {
  export function definePluginEntry<T extends { id: string; name: string; description: string; register(api: unknown): void }>(entry: T): T;
}
