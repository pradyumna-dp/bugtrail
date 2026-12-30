---
"bugtrail-core": minor
"bugtrail-storage-d1": minor
"bugtrail-ui": minor
"bugtrail-cli": minor
"bugtrail-testkit": minor
"bugtrail-mcp": minor
---

Coding agents can read errors and change the status of issues over MCP, at your Bugtrail's address
plus `/mcp`, or through `npx bugtrail-mcp`. They sign in with a new kind of key, the agent key. Run
`bugtrail deploy` to apply the new migration. Storage adapters have one new method, `addKeyProject`.
