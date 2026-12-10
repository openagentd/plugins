# claude-code

Lets OpenAgentd agents hand coding tasks to the [Claude Code](https://code.claude.com/docs/en/setup) CLI
(`claude`). The plugin is a skill and a small Node.js script. The agent runs the
script as a **background shell command**, so it keeps working, and the
session wakes up when Claude Code finishes. The end report holds the answer, an
id to resume the conversation with, and the files that changed.

## Install

In OpenAgentd, open **Settings → Plugins** and choose **Add** next to
Claude Code in the Marketplace. The agent installs the exact version the
marketplace lists, and shows you what the plugin adds before it installs.

From a terminal, the same version by its marketplace name:

```bash
agentd plugin add claude-code
```

It needs:

- the `claude` CLI on PATH, signed in (npm install -g @anthropic-ai/claude-code; run `claude` once and sign in);
- Node.js 18 or newer.

The plugin asks for no permissions: the agent runs the script through its
own `shell` tool, under the same rules as any command it runs.

## What the agent runs

```bash
node <skill-dir>/scripts/claude.mjs [--cwd DIR] [--mode full-auto|edit|read-only] \
  [--model M] [--effort E] [--resume ID] -- "task"
```

```text
[claude] started in /work/api (full-auto)
[claude] …progress…
── answer ──
…
── claude · <model> · 6m12s · resume: <id>
changed: src/routes/users.rs, tests/users.rs
```

**Full auto is the default.** Claude Code edits files and runs any command
without asking (full-auto = `--dangerously-skip-permissions`; edit = `--permission-mode acceptEdits`; read-only = `--permission-mode plan`). The agent can pass `--mode edit` or
`--mode read-only` to lower it.

Stopping the background command (its Stop button, or `kill -- -<pgid>`)
ends Claude Code and everything it started. There is no time limit.

## Develop

The runner (`scripts/runner.mjs`) is a copy of `shared/runner.mjs` at the
root of this repository. Edit the source, then run `make sync`. `make test`
runs every plugin's tests against fake CLIs and fails when a copy is stale.
