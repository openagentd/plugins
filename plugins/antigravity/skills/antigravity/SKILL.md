---
name: antigravity
description: Hand a coding task to the Antigravity CLI (`agy`) as a background shell command, in this workspace or another folder, and get woken with its answer. Use when the user asks for Antigravity, or to run a self-contained task in parallel while you work on something else.
---

# Delegate to Antigravity

`{SKILL_DIR}/scripts/agy.mjs` runs `agy` on one task and prints
short progress lines, then the answer, a footer with `resume: <id>`, and the
files that changed (in a git repository). It needs Node.js 18 or newer.

## Start a task

Run it as a **background** shell command that wakes you when it ends:

```
shell  background=true  wait=true  description="agy: <what>"
  command: node "{SKILL_DIR}/scripts/agy.mjs" --cwd <folder> -- "<task>"
```

- `--cwd`: the folder it works in. Leave it out to use the current workspace.
- Write the task so it stands alone. Antigravity has not seen this conversation,
  so say what to change, where, why, the constraints, how to check the result,
  and what to report back.
- For a long task, use a quoted heredoc so the shell changes nothing:
  `node "{SKILL_DIR}/scripts/agy.mjs" --cwd <folder> - <<'TASK'` … `TASK`
- Then keep working. Several delegates can run at once; give each its own
  folder or its own files, so they don't edit the same lines.

## While it runs

- The command's log, named when it started, shows the progress lines. Read its
  tail to check on it.
- To cancel, run the `kill -- -<pgid>` the start message gave, or let the user
  press Stop on the command. That ends Antigravity and everything it started.
- There is no time limit. You get a reminder about long runs. Decide whether
  to wait, check the log, or cancel.

## When it ends

The end report quotes the last lines: `── answer ──`, the answer, and
`── agy · <model> · <time> · resume: <id>` with `changed: …`. If the answer
is cut off, read the full log. Review the changed files yourself before you
tell the user the work is done.

To follow up in the same Antigravity conversation, start another run with
`--resume <id>` and a task that only says what to do next.

## Options

| Option | Values |
|---|---|
| `--mode` | `full-auto` (default), `edit`, `read-only`. full-auto = `--dangerously-skip-permissions`; edit = `--mode accept-edits`; read-only = `--mode plan` (agy writes a plan and does not change the project). |
| `--model` | see `agy models` |
| `--effort` | `low` … `max` |
| `--resume` | the id from an earlier run's footer |

**Full auto** lets Antigravity edit files and run any command without asking,
like your own `shell`. Use `--mode read-only` for reviews and questions, and
`--mode edit` when it should change files but not run commands that need
approval.

agy takes the task on its command line, so keep a very long task (over ~100 KB) in a file and point to it.

## When it fails

- `` `agy` is not on PATH ``: Antigravity is not installed. Tell the user
  (install the Antigravity CLI (`agy`) and run `agy install`; https://antigravity.google/).
- Not signed in, or a quota or auth error from Antigravity: relay the message
  (run `agy` once and sign in). Never ask for or handle their credentials.
- `failed (exit N)`: the lines after it are Antigravity's own error output.
