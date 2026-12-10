---
name: codex
description: Hand a coding task to the Codex CLI (`codex`) as a background shell command, in this workspace or another folder, and get woken with its answer. Use when the user asks for Codex, or to run a self-contained task in parallel while you work on something else.
---

# Delegate to Codex

`{SKILL_DIR}/scripts/codex.mjs` runs `codex` on one task and prints
short progress lines, then the answer, a footer with `resume: <id>`, and the
files that changed (in a git repository). It needs Node.js 18 or newer.

## Start a task

Run it as a **background** shell command that wakes you when it ends:

```
shell  background=true  wait=true  description="codex: <what>"
  command: node "{SKILL_DIR}/scripts/codex.mjs" --cwd <folder> -- "<task>"
```

- `--cwd`: the folder it works in. Leave it out to use the current workspace.
- Write the task so it stands alone. Codex has not seen this conversation,
  so say what to change, where, why, the constraints, how to check the result,
  and what to report back.
- For a long task, use a quoted heredoc so the shell changes nothing:
  `node "{SKILL_DIR}/scripts/codex.mjs" --cwd <folder> - <<'TASK'` … `TASK`
- Then keep working. Several delegates can run at once; give each its own
  folder or its own files, so they don't edit the same lines.

## While it runs

- The command's log, named when it started, shows the progress lines. Read its
  tail to check on it.
- To cancel, run the `kill -- -<pgid>` the start message gave, or let the user
  press Stop on the command. That ends Codex and everything it started.
- There is no time limit. You get a reminder about long runs. Decide whether
  to wait, check the log, or cancel.

## When it ends

The end report quotes the last lines: `── answer ──`, the answer, and
`── codex · <model> · <time> · resume: <id>` with `changed: …`. If the answer
is cut off, read the full log. Review the changed files yourself before you
tell the user the work is done.

To follow up in the same Codex conversation, start another run with
`--resume <id>` and a task that only says what to do next.

## Options

| Option | Values |
|---|---|
| `--mode` | `full-auto` (default), `edit`, `read-only`. full-auto = `--dangerously-bypass-approvals-and-sandbox`; edit = `--sandbox workspace-write`; read-only = `--sandbox read-only`. |
| `--model` | a model name Codex knows (default: the `model` in `~/.codex/config.toml`) |
| `--effort` | `minimal`, `low`, `medium`, `high`, `xhigh` |
| `--resume` | the id from an earlier run's footer |

**Full auto** lets Codex edit files and run any command without asking,
like your own `shell`. Use `--mode read-only` for reviews and questions, and
`--mode edit` when it should change files but not run commands that need
approval.

Codex reads `AGENTS.md` in the target folder. A resumed run uses the folder and sandbox given now.

## When it fails

- `` `codex` is not on PATH ``: Codex is not installed. Tell the user
  (npm install -g @openai/codex; https://developers.openai.com/codex/cli).
- Not signed in, or a quota or auth error from Codex: relay the message
  (run `codex login`). Never ask for or handle their credentials.
- `failed (exit N)`: the lines after it are Codex's own error output.
