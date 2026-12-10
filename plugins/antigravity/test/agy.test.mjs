import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmp, fakeCli, lastCall, runScript, gitRepo } from "../../../shared/testkit.mjs";

const SCRIPT = join(import.meta.dirname, "..", "skills", "antigravity", "scripts", "agy.mjs");
const fixture = (name) => join(import.meta.dirname, "fixtures", name);

function bin(name = "agy.jsonl") {
  const dir = tmp("agy");
  fakeCli(dir, "agy", fixture(name));
  return dir;
}

test("full auto by default: the task in --print=, stream-json, the result event's answer", async () => {
  const b = bin();
  const repo = gitRepo();
  const r = await runScript(SCRIPT, ["--cwd", repo, "--resume", "1e8f8cc7-bd70-4aa4-9537-2b51e838a8e1", "-dash task"], { bin: b, env: { FAKE_WRITE: "x.txt" } });
  assert.equal(r.code, 0, r.out);
  const call = lastCall(b, "agy");
  assert.deepEqual(call.args, ["--print=-dash task", "--output-format=stream-json", "--dangerously-skip-permissions", "--conversation=1e8f8cc7-bd70-4aa4-9537-2b51e838a8e1"]);
  assert.equal(call.input, "", "agy gets nothing on stdin");
  assert.match(r.out, /── answer ──\nHow can I help you\?\n── agy · \d+s · resume: 1e8f8cc7-bd70-4aa4-9537-2b51e838a8e1\nchanged: x\.txt\n$/);
});

test("plan mode (read-only) has no result event: the last message is the answer", async () => {
  const b = bin("agy-plan.jsonl");
  const r = await runScript(SCRIPT, ["--mode", "read-only", "--model", "m", "--effort", "low", "look"], { bin: b, cwd: tmp("w") });
  assert.equal(r.code, 0, r.out);
  assert.deepEqual(lastCall(b, "agy").args.slice(2), ["--mode=plan", "--model=m", "--effort=low"]);
  assert.match(r.out, /\[agy\] write_to_file \/Users\/me\/\.gemini\/antigravity-cli\/brain\/.*implementation_plan\.md\n/);
  assert.match(r.out, /── answer ──\npong\n/);
  assert.match(r.out, /resume: b47d1534-3c59-4727-9d91-fe982cbf7daa/);
});

test("edit mode", async () => {
  const b = bin();
  await runScript(SCRIPT, ["--mode", "edit", "x"], { bin: b, cwd: tmp("w") });
  assert.deepEqual(lastCall(b, "agy").args.slice(2), ["--mode=accept-edits"]);
});
