// Test helpers for the coding-agent plugins: fake CLIs on PATH and a way to
// run a plugin's script against them.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

export const tmp = (prefix) => mkdtempSync(join(tmpdir(), `oad-${prefix}-`));

/**
 * Writes an executable fake `name` into `bin`. It records its arguments, cwd
 * and stdin in `<bin>/<name>.call.json`, prints `fixture` (a file of JSON
 * lines), and then follows `FAKE_*` variables:
 *   FAKE_WRITE=<file>  create that file in its cwd
 *   FAKE_STDERR=<text> print it on stderr
 *   FAKE_EXIT=<n>      exit with n
 *   FAKE_HANG=1        start a grandchild `sleep`, write both pids to <bin>/pids, and wait for ever
 */
export function fakeCli(bin, name, fixture) {
  const path = join(bin, name);
  const script = `#!/usr/bin/env node
const fs = require("fs"), path = require("path"), cp = require("child_process");
let input = "";
try { if (!process.stdin.isTTY) input = fs.readFileSync(0, "utf8"); } catch {}
fs.writeFileSync(${JSON.stringify(path + ".call.json")}, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), input }));
if (process.argv.includes("--version")) { console.log("9.9.9 (fake)"); process.exit(0); }
process.stdout.write(fs.readFileSync(${JSON.stringify(fixture)}, "utf8"));
if (process.env.FAKE_WRITE) fs.writeFileSync(path.join(process.cwd(), process.env.FAKE_WRITE), "new\\n");
if (process.env.FAKE_STDERR) process.stderr.write(process.env.FAKE_STDERR + "\\n");
if (process.env.FAKE_HANG) {
  const g = cp.spawn("sleep", ["300"], { stdio: "ignore" });
  fs.writeFileSync(${JSON.stringify(join(bin, "pids"))}, process.pid + " " + g.pid);
  setInterval(() => {}, 1000);
} else process.exit(Number(process.env.FAKE_EXIT || 0));
`;
  writeFileSync(path, script);
  chmodSync(path, 0o755);
  return path;
}

export const lastCall = (bin, name) => JSON.parse(readFileSync(join(bin, `${name}.call.json`), "utf8"));

/** Runs `node <script> ...args` with `bin` first on PATH; resolves to { code, out }. */
export function runScript(script, args, { bin, cwd, env = {}, input } = {}) {
  return new Promise((ok) => {
    const child = spawn(process.execPath, [script, ...args], {
      cwd,
      env: { ...process.env, ...env, PATH: `${bin}${delimiter}${env.PATH ?? process.env.PATH}` },
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    if (input !== undefined) child.stdin.end(input);
    child.on("close", (code) => ok({ code, out }));
  });
}

/** A new git repository with one commit, in a fresh temporary folder. */
export function gitRepo() {
  const dir = tmp("repo");
  const git = (...a) => spawnSync("git", a, { cwd: dir, encoding: "utf8" });
  git("init", "-q");
  writeFileSync(join(dir, "README.md"), "demo\n");
  git("add", ".");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  return dir;
}

export const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export async function waitFor(check, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return check();
}

export { existsSync };
