# Plan 4: superseded

The OpenShell middleware adapter was dropped for scope: every web fetch the agent makes returns as a tool result, which the plugin's tool-result hook already scans, so the middleware would scan the same content twice and add a second language. OpenShell stays central through the sandbox and the network policy (Plan 5). `clamclaw serve` was removed with it.
