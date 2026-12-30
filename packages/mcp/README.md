<div align="center">

<img src="https://raw.githubusercontent.com/pradyumna-dp/bugtrail/main/docs/images/logo.png" width="72" height="72" alt="">

<h1>bugtrail-mcp</h1>

<p><strong>Let your coding agent read your errors and help fix them.</strong></p>

<p>
<a href="https://www.npmjs.com/package/bugtrail-mcp"><img src="https://img.shields.io/npm/v/bugtrail-mcp?color=2c5bf2" alt="Version on npm"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml"><img src="https://github.com/pradyumna-dp/bugtrail/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI"></a>
<a href="https://github.com/pradyumna-dp/bugtrail/blob/main/LICENSE"><img src="https://img.shields.io/badge/licence-Apache%202.0-green" alt="Licence: Apache 2.0"></a>
</p>

<p>
<a href="https://github.com/pradyumna-dp/bugtrail#readme">What is Bugtrail?</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#get-started">Get started</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail#packages">All packages</a> ·
<a href="https://github.com/pradyumna-dp/bugtrail/issues">Report a problem</a>
</p>

</div>

> Part of [Bugtrail](https://github.com/pradyumna-dp/bugtrail), open-source error tracking that runs in your own cloud. Your errors stay with you.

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
