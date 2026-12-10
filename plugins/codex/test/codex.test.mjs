import { test } from "node:test";
import assert from "node:assert/strict";
import { realpathSync } from "node:fs";
import { join } from "node:path";
import { tmp, fakeCli, lastCall, runScript, gitRepo } from "../../../shared/testkit.mjs";

const SCRIPT = join(import.meta.dirname, "..", "skills", "codex", "scripts", "codex.mjs");
const fixture = (name) => join(import.meta.dirname, "fixtures", name);

function bin(name = "codex.jsonl") {
  const dir = tmp("codex");
  fakeCli(dir, "codex", fixture(name));
  return dir;
}

test("full auto by default: exec --json in the folder, the task on stdin", async () => {
  const b = bin();
  const repo = realpathSync(gitRepo());
  const r = await runScript(SCRIPT, ["--cwd", repo, "Paginate /users"], { bin: b, env: { FAKE_WRITE: "users.rs" } });
  assert.equal(r.code, 0, r.out);
  const call = lastCall(b, "codex");
  assert.deepEqual(call.args, ["exec", "--json", "--skip-git-repo-check", "-C", repo, "--dangerously-bypass-approvals-and-sandbox", "-"]);
  assert.equal(call.input, "Paginate /users");
  assert.match(r.out, /\[codex\] \$ bash -lc 'rg -n users src'\n/);
  assert.match(r.out, /\[codex\] edited \/work\/demo\/src\/routes\/users\.rs\n/);
  assert.match(r.out, /\[codex\]   exit 101\n/);
  assert.doesNotMatch(r.out, /Looking at the routes/, "reasoning stays out of the log");
  assert.match(r.out, /── answer ──\nAdded cursor pagination to \/users\. One existing test still fails \(unrelated\)\.\n/);
  assert.match(r.out, /── codex · \d+s · resume: 0199a213-81c0-7800-8aa1-bbab2a035a53\nchanged: users\.rs\n$/);
});

test("resume goes after the options, and the modes map to sandboxes", async () => {
  const b = bin();
  const w = realpathSync(tmp("w"));
  await runScript(SCRIPT, ["--model", "gpt-5", "--effort", "high", "--resume", "0199", "--mode", "edit", "go on"], { bin: b, cwd: w });
  assert.deepEqual(lastCall(b, "codex").args, ["exec", "--json", "--skip-git-repo-check", "-C", w, "--sandbox", "workspace-write", "-m", "gpt-5", "-c", 'model_reasoning_effort="high"', "resume", "0199", "-"]);
  await runScript(SCRIPT, ["--mode", "read-only", "look"], { bin: b, cwd: w });
  assert.deepEqual(lastCall(b, "codex").args.slice(5, 7), ["--sandbox", "read-only"]);
});

test("a failed turn fails the run with Codex's message", async () => {
  const r = await runScript(SCRIPT, ["x"], { bin: bin("codex-failed.jsonl"), cwd: tmp("w"), env: { FAKE_EXIT: "1" } });
  assert.equal(r.code, 1);
  assert.match(r.out, /\[codex\] error: Reconnecting\.\.\. 1\/5\n/);
  assert.match(r.out, /── codex failed \(exit 1\) ──\nCodex turn failed: unexpected status 401 Unauthorized\n/);
  assert.match(r.out, /resume: 0199a213-0000-7000-8000-000000000002/);
});
