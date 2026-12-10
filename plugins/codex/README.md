# codex

Lets OpenAgentd agents hand coding tasks to the [Codex](https://developers.openai.com/codex/cli) CLI
(`codex`). The plugin is a skill and a small Node.js script. The agent runs the
script as a **background shell command**, so it keeps working, and the
session wakes up when Codex finishes. The end report holds the answer, an
id to resume the conversation with, and the files that changed.

## Install

In OpenAgentd, open **Settings → Plugins** and choose **Add** next to
Codex in the Marketplace. The agent installs the exact version the
marketplace lists, and shows you what the plugin adds before it installs.

From a terminal, the same version by its marketplace name:

```bash
agentd plugin add codex
```

It needs:

- the `codex` CLI on PATH, signed in (npm install -g @openai/codex; run `codex login`);
- Node.js 18 or newer.

The plugin asks for no permissions: the agent runs the script through its
own `shell` tool, under the same rules as any command it runs.

## What the agent runs

```bash
node <skill-dir>/scripts/codex.mjs [--cwd DIR] [--mode full-auto|edit|read-only] \
  [--model M] [--effort E] [--resume ID] -- "task"
```

```text
[codex] started in /work/api (full-auto)
[codex] …progress…
── answer ──
…
── codex · <model> · 6m12s · resume: <id>
changed: src/routes/users.rs, tests/users.rs
```

**Full auto is the default.** Codex edits files and runs any command
without asking (full-auto = `--dangerously-bypass-approvals-and-sandbox`; edit = `--sandbox workspace-write`; read-only = `--sandbox read-only`). The agent can pass `--mode edit` or
`--mode read-only` to lower it.

Stopping the background command (its Stop button, or `kill -- -<pgid>`)
ends Codex and everything it started. There is no time limit.

## Develop

The runner (`scripts/runner.mjs`) is a copy of `shared/runner.mjs` at the
root of this repository. Edit the source, then run `make sync`. `make test`
runs every plugin's tests against fake CLIs and fails when a copy is stale.
