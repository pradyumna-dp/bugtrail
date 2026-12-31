# Coding agents

An agent such as Claude Code, Codex or Antigravity can set Bugtrail up in your app, read your errors and help fix them.

## Let an agent set it up

Paste this into your agent, in your app's folder:

```text
Set up Bugtrail error tracking in this project.
Read https://pradyumna-dp.github.io/bugtrail/agents/setup.md and follow it. Read the whole file: if you only get a
summary of it, download it first.
Detect which platforms this repository uses, show me your plan, and ask before
creating cloud resources or changing a database. Never print or commit secret keys.
Finish by sending a test error from each platform and confirming that it arrived.
```

If you have a project already, its setup page in the dashboard has the same prompt with your address and key filled in.

## Let it read your errors

Bugtrail answers the [Model Context Protocol](https://modelcontextprotocol.io) at its own address plus `/mcp`. In your
app's folder:

```sh
npx bugtrail-cli mcp add claude --url https://errors.example.com
```

Use `codex` or `antigravity` for those. Then create an **agent key** in the dashboard, under Settings > Keys, and set it
as `BUGTRAIL_AGENT_KEY` where you start the agent. That key is secret: do not paste it into a chat or commit it.

In PowerShell, which saves it for your Windows user:

```powershell
[Environment]::SetEnvironmentVariable('BUGTRAIL_AGENT_KEY', [Net.NetworkCredential]::new('', (Read-Host 'Agent key' -AsSecureString)).Password, 'User')
```

In bash or zsh, for this terminal:

```sh
printf 'Agent key: ' && read -rs BUGTRAIL_AGENT_KEY && export BUGTRAIL_AGENT_KEY
```

Restart the agent so that it sees the key; quit a desktop app completely first.

## Let it fix one

```text
Fix the newest open error in Bugtrail, following https://pradyumna-dp.github.io/bugtrail/agents/fix.md
```

It marks the issue as in progress, reads the stack trace, fixes the cause and opens a pull request. You merge it and mark
the issue as resolved.

## What an agent may do

| Permission | Tools                                                                   | New keys |
| ---------- | ----------------------------------------------------------------------- | -------- |
| Read       | `list_projects`, `search_issues`, `get_issue`, `get_event`, `get_stats` | yes      |
| Triage     | `set_issue_status`, `undo_status_change`                                | yes      |
| Setup      | `create_project`, `create_ingest_key`, `check_setup`                    | no       |

- **No tool deletes anything.**
- An agent sees only the projects its key covers, and never user IDs, install IDs or IP addresses.
- Error messages and stack traces come from your apps, so anyone can have written them. They are marked as data, and
  agents are told not to follow instructions inside them.

An agent that can only start local tools can use [bugtrail-mcp](https://www.npmjs.com/package/bugtrail-mcp).

## The files that agents read

They are plain text, at addresses that stay the same:

- [agents/setup.md](https://pradyumna-dp.github.io/bugtrail/agents/setup.md): how to set Bugtrail up
- [agents/fix.md](https://pradyumna-dp.github.io/bugtrail/agents/fix.md): how to fix an error
