import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs, changedFiles, formatDuration, short } from "./runner.mjs";
import { tmp, fakeCli, lastCall, runScript, gitRepo, alive, waitFor } from "./testkit.mjs";

const RUNNER = pathToFileURL(join(import.meta.dirname, "runner.mjs")).href;

/** A plugin script for a fake `demo` CLI whose events are `{"say"}`, `{"answer","id"}` or `{"fail"}`. */
function demoScript(dir) {
  const path = join(dir, "demo.mjs");
  writeFileSync(
    path,
    `import { main } from ${JSON.stringify(RUNNER)};
process.exitCode = await main({
  title: "Demo", bin: "demo", script: "demo.mjs",
  args: (o, task) => ({ args: ["--mode", o.mode, ...(o.resume ? ["--resume", o.resume] : [])], input: task }),
  event(ev, state, say) {
    if (ev.say) say(ev.say);
    if (ev.answer) { state.answer = ev.answer; state.session = ev.id; }
    if (ev.fail) state.error = ev.fail;
  },
});
`,
  );
  return path;
}

function setup(lines) {
  const bin = tmp("bin");
  const fixture = join(bin, "fixture.jsonl");
  writeFileSync(fixture, lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n") + "\n");
  fakeCli(bin, "demo", fixture);
  return { bin, script: demoScript(bin) };
}

test("parseArgs reads options, joins the task, and refuses bad input", () => {
  const o = parseArgs(["--cwd", "../api", "--model=m1", "--resume", "r1", "fix", "the", "bug"]);
  assert.deepEqual([o.cwd, o.model, o.resume, o.mode, o.task], ["../api", "m1", "r1", "full-auto", "fix the bug"]);
  assert.equal(parseArgs(["--", "--not-an-option"]).task, "--not-an-option");
  assert.throws(() => parseArgs(["--mode", "yolo"]), /--mode must be one of/);
  assert.throws(() => parseArgs(["--wat"]), /unknown option/);
  assert.throws(() => parseArgs(["--cwd"]), /needs a value/);
});

test("changedFiles lists only status lines that are new, with renames resolved", () => {
  const before = new Set([" M a.txt", "?? old.txt"]);
  const after = new Set([" M a.txt", "?? old.txt", " M b.txt", "R  c.txt -> d.txt"]);
  assert.deepEqual(changedFiles(before, after), ["b.txt", "d.txt"]);
  assert.equal(changedFiles(null, after), null);
});

test("formatDuration and short", () => {
  assert.equal(formatDuration(4200), "4s");
  assert.equal(formatDuration(372000), "6m12s");
  assert.equal(formatDuration(3_720_000), "1h2m");
  assert.equal(short("a\n  b", 10), "a b");
  assert.equal(short("x".repeat(20), 5), "xxxx…");
});

test("a run prints progress, then the answer, resume id and changed files", async () => {
  const { bin, script } = setup([{ say: "reading" }, "plain text", { answer: "All done.", id: "sess-1" }]);
  const repo = gitRepo();
  const r = await runScript(script, ["--cwd", repo, "do it"], { bin, env: { FAKE_WRITE: "new.txt" } });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /\[demo\] started in .* \(full-auto\)/);
  assert.match(r.out, /\[demo\] reading\n/);
  assert.match(r.out, /── answer ──\nAll done\.\n── demo · \d+s · resume: sess-1\nchanged: new\.txt\n$/);
  assert.doesNotMatch(r.out, /plain text/, "non-JSON lines only show when the run fails");
  const call = lastCall(bin, "demo");
  assert.equal(call.input, "do it");
  assert.equal(call.cwd, await import("node:fs").then((fs) => fs.realpathSync(repo)));
});

test("the task can come from stdin, and --cwd defaults to the current folder", async () => {
  const { bin, script } = setup([{ answer: "ok", id: "s" }]);
  const here = tmp("here");
  const r = await runScript(script, ["-"], { bin, cwd: here, input: "task from stdin\n" });
  assert.equal(r.code, 0, r.out);
  assert.equal(lastCall(bin, "demo").input, "task from stdin");
  assert.doesNotMatch(r.out, /changed:/, "no git repository, no changed-files line");
});

test("a failing CLI shows its error, raw output and stderr, and keeps its exit code", async () => {
  const { bin, script } = setup(["boom: not signed in", { fail: "turn failed" }]);
  const r = await runScript(script, ["x"], { bin, env: { FAKE_EXIT: "3", FAKE_STDERR: "please log in" } });
  assert.equal(r.code, 3);
  assert.match(r.out, /── demo failed \(exit 3\) ──\nturn failed\nboom: not signed in\nplease log in\n/);
});

test("exit 0 without an answer still counts as a failure", async () => {
  const { bin, script } = setup([{ say: "hmm" }]);
  const r = await runScript(script, ["x"], { bin });
  assert.equal(r.code, 1);
  assert.match(r.out, /demo failed \(exit 0\)/);
});

test("usage errors and a missing CLI", async () => {
  const { bin, script } = setup([]);
  assert.match((await runScript(script, [], { bin })).out, /no task given/);
  assert.match((await runScript(script, ["--cwd", "/no/such/dir", "x"], { bin })).out, /is not a folder/);
  const r = await runScript(script, ["x"], { bin: tmp("empty"), env: { PATH: "/nonexistent" } });
  assert.equal(r.code, 127);
  assert.match(r.out, /`demo` is not on PATH/);
});

/** Starts the script as a background command does: its own process group. */
function startInGroup(script, bin) {
  const child = spawn(process.execPath, [script, "hang"], { detached: true, env: { ...process.env, FAKE_HANG: "1", PATH: `${bin}:${process.env.PATH}` }, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  const closed = new Promise((ok) => child.on("close", (code, signal) => ok({ code, signal, out: () => out })));
  return { child, closed };
}

test("stopping the command's process group ends the CLI and what it started", async () => {
  const { bin, script } = setup([{ say: "working" }]);
  const { child, closed } = startInGroup(script, bin);
  assert.ok(await waitFor(() => { try { readFileSync(join(bin, "pids")); return true; } catch { return false; } }));
  const [cli, grandchild] = readFileSync(join(bin, "pids"), "utf8").split(" ").map(Number);
  process.kill(-child.pid, "SIGTERM"); // what `kill -- -<pgid>` and the Stop button do
  await closed;
  assert.ok(await waitFor(() => !alive(cli) && !alive(grandchild)), "CLI and grandchild are gone");
});

test("SIGTERM to the runner alone is passed on to the CLI", async () => {
  const { bin, script } = setup([{ say: "working", }, { answer: "partial", id: "sess-9" }]);
  const { child, closed } = startInGroup(script, bin);
  assert.ok(await waitFor(() => { try { readFileSync(join(bin, "pids")); return true; } catch { return false; } }));
  const [cli, grandchild] = readFileSync(join(bin, "pids"), "utf8").split(" ").map(Number);
  child.kill("SIGTERM");
  const end = await closed;
  assert.equal(end.code, 143);
  assert.match(end.out(), /\[demo\] stopped \(SIGTERM\)\nresume: sess-9\n/);
  assert.ok(await waitFor(() => !alive(cli)), "CLI is gone");
  try { process.kill(-child.pid, "SIGKILL"); } catch {} // the grandchild, as the group kill that follows would
  assert.ok(await waitFor(() => !alive(grandchild)));
});
