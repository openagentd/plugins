// Shared runner for the coding-agent plugins (claude-code, codex, antigravity).
//
// The source lives in `shared/runner.mjs` of the plugins repository; `make sync`
// copies it next to each plugin's script, and `make test` fails when a copy
// differs. Edit the source, never a copy.
//
// A plugin's script hands an adapter to `main`. The runner reads the options,
// starts the CLI in the target folder, turns its JSON events into short
// progress lines, and ends with the answer and a footer:
//
//   ── answer ──
//   <final message>
//   ── codex · gpt-5 · 6m12s · resume: <id>
//   changed: src/a.rs, src/b.rs
//
// The CLI stays in the runner's process group, so stopping the background
// command (its Stop button or `kill -- -<pgid>`) ends the CLI and everything
// it started. A SIGTERM sent to the runner alone is passed on to the CLI.

import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

export const MODES = ["full-auto", "edit", "read-only"];
const STDERR_KEEP = 64 * 1024;
const RAW_KEEP = 40;
const KILL_GRACE_MS = 5000;

const USAGE = (a) => `Usage: ${a.script} [options] [--] <task>   (or "-" to read the task from stdin)

Runs the ${a.title} CLI (\`${a.bin}\`) on one task and prints its progress, then the
answer, the id to resume the conversation with, and the files that changed.

Options:
  --cwd DIR       folder the CLI works in (default: the current folder)
  --model NAME    model to use (default: the CLI's own setting)
  --effort LEVEL  reasoning effort${a.effort ? ` (${a.effort})` : " (not supported by this CLI)"}
  --resume ID     continue the conversation an earlier run printed
  --mode MODE     full-auto (default: edits and any command, no approvals),
                  edit (file edits only), read-only (look, don't change)
  --version       print the CLI's version
  --help          this text
`;

/** Parses the command line. Throws an Error whose message is for the user. */
export function parseArgs(argv) {
  const o = { cwd: null, model: null, effort: null, resume: null, mode: "full-auto", version: false, help: false, task: null };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--") {
      rest.push(...argv.slice(i + 1));
      break;
    }
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    const name = eq > 0 ? a.slice(0, eq) : a;
    const takes = ["--cwd", "--model", "--effort", "--resume", "--mode"];
    if (takes.includes(name)) {
      const value = eq > 0 ? a.slice(eq + 1) : argv[++i];
      if (value === undefined || value === "") throw new Error(`${name} needs a value`);
      o[name.slice(2)] = value;
    } else if (a === "--version") o.version = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (a.startsWith("--")) throw new Error(`unknown option ${a} (see --help)`);
    else rest.push(a);
  }
  if (!MODES.includes(o.mode)) throw new Error(`--mode must be one of: ${MODES.join(", ")}`);
  if (rest.length) o.task = rest.join(" ");
  return o;
}

function readTask(o) {
  if (o.task !== null && o.task !== "-") return o.task.trim();
  if (o.task === null && process.stdin.isTTY) return "";
  try {
    return readFileSync(0, "utf8").trim();
  } catch {
    return "";
  }
}

/** `git status --porcelain` lines, or null outside a git repository. */
function gitStatus(cwd) {
  const r = spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], { cwd, encoding: "utf8" });
  if (r.status !== 0) return null;
  return new Set(r.stdout.split("\n").filter(Boolean));
}

/** Paths whose status line is new after the run. */
export function changedFiles(before, after) {
  if (!before || !after) return null;
  const out = [];
  for (const line of after) {
    if (before.has(line)) continue;
    let path = line.slice(3);
    const arrow = path.indexOf(" -> ");
    if (arrow >= 0) path = path.slice(arrow + 4);
    out.push(path.replace(/^"|"$/g, ""));
  }
  return out;
}

export function formatDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}h${m}m` : m ? `${m}m${r}s` : `${r}s`;
}

/** One line, at most `max` characters. */
export function short(text, max = 160) {
  const one = String(text ?? "").replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/**
 * Runs `adapter` with `argv` and resolves to the exit code.
 *
 * adapter: {
 *   title, bin, script,            // "Codex", "codex", "codex.mjs"
 *   effort?,                       // the levels it accepts, shown in --help; absent: --effort is refused
 *   args(o, task) -> { args: string[], input?: string },
 *   event(ev, state, say),         // one parsed JSON line; `say(text)` prints a progress line;
 *                                  // sets state.answer, state.session, state.model, state.cost, state.error
 *   finish?(state),                // after the CLI exits, before the answer is printed
 * }
 */
export async function main(adapter, argv = process.argv.slice(2), io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }) {
  let o;
  try {
    o = parseArgs(argv);
  } catch (e) {
    io.err(`${adapter.script}: ${e.message}\n`);
    return 2;
  }
  if (o.help) {
    io.out(USAGE(adapter));
    return 0;
  }
  if (o.version) {
    const r = spawnSync(adapter.bin, ["--version"], { encoding: "utf8" });
    if (r.error) {
      io.err(notFound(adapter));
      return 127;
    }
    io.out(`${adapter.bin} ${(r.stdout || r.stderr).trim()}\n`);
    return r.status ?? 1;
  }
  if (o.effort && !adapter.effort) {
    io.err(`${adapter.script}: ${adapter.title} has no effort setting; leave out --effort\n`);
    return 2;
  }
  const cwd = resolve(o.cwd ?? process.cwd());
  if (!existsSync(cwd) || !statSync(cwd).isDirectory()) {
    io.err(`${adapter.script}: --cwd ${cwd} is not a folder\n`);
    return 2;
  }
  const task = readTask(o);
  if (!task) {
    io.err(`${adapter.script}: no task given (pass it as an argument, or "-" to read stdin)\n`);
    return 2;
  }

  const before = gitStatus(cwd);
  const started = Date.now();
  const { args, input } = adapter.args(o, task, cwd);
  const state = { answer: null, session: o.resume, model: o.model, cost: null, error: null };
  const say = (text) => io.out(`[${adapter.bin}] ${text}\n`);
  say(`started in ${cwd} (${o.mode}${o.resume ? `, resuming ${o.resume}` : ""})`);

  const child = spawn(adapter.bin, args, { cwd, stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"] });
  let stopping = null;
  const stop = (signal) => {
    if (stopping) return;
    stopping = signal;
    child.kill("SIGTERM");
    setTimeout(() => child.kill("SIGKILL"), KILL_GRACE_MS).unref();
  };
  const handlers = ["SIGTERM", "SIGINT", "SIGHUP"].map((s) => [s, () => stop(s)]);
  for (const [s, h] of handlers) process.on(s, h);

  const spawned = new Promise((ok) => {
    child.once("spawn", () => ok(null));
    child.once("error", (e) => ok(e));
  });
  const spawnError = await spawned;
  if (spawnError) {
    for (const [s, h] of handlers) process.off(s, h);
    io.err(spawnError.code === "ENOENT" ? notFound(adapter) : `${adapter.script}: could not start ${adapter.bin}: ${spawnError.message}\n`);
    return 127;
  }
  if (input !== undefined) {
    child.stdin.on("error", () => {});
    child.stdin.end(input);
  }

  let stderr = "";
  child.stderr.on("data", (d) => {
    stderr = (stderr + d).slice(-STDERR_KEEP);
  });
  const raw = [];
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on("line", (line) => {
    const text = line.trim();
    if (!text) return;
    let ev;
    try {
      ev = JSON.parse(text);
    } catch {
      raw.push(line);
      if (raw.length > RAW_KEEP) raw.shift();
      return;
    }
    try {
      adapter.event(ev, state, say);
    } catch (e) {
      say(`(could not read an event: ${e.message})`);
    }
  });
  const [code, signal] = await new Promise((ok) => child.once("close", (c, s) => ok([c, s])));
  for (const [s, h] of handlers) process.off(s, h);
  adapter.finish?.(state);

  if (stopping) {
    say(`stopped (${stopping})`);
    if (state.session) io.out(`resume: ${state.session}\n`);
    return 143;
  }
  const failed = code !== 0 || signal !== null || state.error !== null || state.answer === null;
  if (state.answer !== null) io.out(`── answer ──\n${state.answer.trim()}\n`);
  if (failed) {
    io.out(`── ${adapter.bin} failed${code !== null ? ` (exit ${code})` : signal ? ` (${signal})` : ""} ──\n`);
    if (state.error) io.out(`${state.error}\n`);
    if (raw.length) io.out(`${raw.join("\n")}\n`);
    const tail = stderr.trim().split("\n").slice(-RAW_KEEP).join("\n");
    if (tail) io.out(`${tail}\n`);
  }
  const facts = [adapter.bin, state.model, formatDuration(Date.now() - started)];
  if (typeof state.cost === "number") facts.push(`$${state.cost.toFixed(2)}`);
  if (state.session) facts.push(`resume: ${state.session}`);
  io.out(`── ${facts.filter(Boolean).join(" · ")}\n`);
  const changed = changedFiles(before, gitStatus(cwd));
  if (changed) io.out(changed.length ? `changed: ${changed.join(", ")}\n` : "changed: nothing\n");
  if (!failed) return 0;
  return code && code !== 0 ? code : 1;
}

function notFound(a) {
  return `${a.script}: \`${a.bin}\` is not on PATH. Install the ${a.title} CLI and sign in to it first.\n`;
}
