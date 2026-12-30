# bugtrail-mcp

Lets a coding agent read the errors in your [Bugtrail](https://github.com/pradyumna-dp/bugtrail) and change
the status of issues.

Bugtrail itself answers [MCP](https://modelcontextprotocol.io) at its address plus `/mcp`. Use that when your agent
can connect to a remote server. This package is for agents that only start local tools.

Create an agent key in Bugtrail, under Settings > Keys, then tell your agent to run:

```sh
npx bugtrail-mcp
```

with these environment variables:

| Variable             | Value                                                              |
| -------------------- | ------------------------------------------------------------------ |
| `BUGTRAIL_URL`       | The address of your Bugtrail, such as `https://errors.example.com` |
| `BUGTRAIL_AGENT_KEY` | The agent key. Keep it out of files you commit.                    |

## What an agent may do

| Permission | Tools                                                                   | New keys |
| ---------- | ----------------------------------------------------------------------- | -------- |
| Read       | `list_projects`, `search_issues`, `get_issue`, `get_event`, `get_stats` | yes      |
| Triage     | `set_issue_status`, `undo_status_change`                                | yes      |
| Setup      | `create_project`, `create_ingest_key`, `check_setup`                    | no       |

No tool deletes anything. Error messages and stack traces come from your apps, so anyone can have written them: they
are marked as data, and agents are told not to follow instructions inside them.
