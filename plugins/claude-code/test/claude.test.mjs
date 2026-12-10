import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmp, fakeCli, lastCall, runScript, gitRepo } from "../../../shared/testkit.mjs";

const SCRIPT = join(import.meta.dirname, "..", "skills", "claude-code", "scripts", "claude.mjs");
const fixture = (name) => join(import.meta.dirname, "fixtures", name);

function bin(name = "claude.jsonl") {
  const dir = tmp("claude");
  fakeCli(dir, "claude", fixture(name));
  return dir;
}

test("full auto by default: print mode, stream-json, the task on stdin", async () => {
  const b = bin();
  const repo = gitRepo();
  const r = await runScript(SCRIPT, ["--cwd", repo, "Add add()"], { bin: b, env: { FAKE_WRITE: "add.js" } });
  assert.equal(r.code, 0, r.out);
  const call = lastCall(b, "claude");
  assert.deepEqual(call.args, ["-p", "--output-format", "stream-json", "--verbose", "--dangerously-skip-permissions"]);
  assert.equal(call.input, "Add add()");
  assert.match(r.out, /\[claude\] says: I'll add the add\(\) function and a test\.\n/);
  assert.match(r.out, /\[claude\] Write: \/work\/demo\/src\/add\.js\n/);
  assert.match(r.out, /\[claude\] Bash: npm test\n/);
  assert.match(r.out, /── answer ──\nAdded add\(\) in src\/add\.js; the test passes\.\n/);
  assert.match(r.out, /── claude · claude-sonnet-4-5 · \d+s · \$0\.04 · resume: 5f0c2a9e-1b7d-4c1a-9a51-3e0d2b7c8f10\nchanged: add\.js\n$/);
});

test("model, effort, resume and the lower modes map to Claude Code's flags", async () => {
  const b = bin();
  await runScript(SCRIPT, ["--model", "opus", "--effort", "high", "--resume", "abc", "--mode", "edit", "go on"], { bin: b, cwd: tmp("w") });
  assert.deepEqual(lastCall(b, "claude").args.slice(4), ["--permission-mode", "acceptEdits", "--model", "opus", "--effort", "high", "--resume", "abc"]);
  await runScript(SCRIPT, ["--mode", "read-only", "look"], { bin: b, cwd: tmp("w") });
  assert.deepEqual(lastCall(b, "claude").args.slice(4), ["--permission-mode", "plan"]);
});

test("an error result fails the run and still gives the resume id", async () => {
  const r = await runScript(SCRIPT, ["x"], { bin: bin("claude-error.jsonl"), cwd: tmp("w") });
  assert.equal(r.code, 1);
  assert.match(r.out, /── claude failed \(exit 0\) ──\nClaude Code ended with error_max_turns and no answer\n/);
  assert.match(r.out, /\$1\.50 · resume: 7a1d0000-0000-4000-8000-000000000001/);
});
