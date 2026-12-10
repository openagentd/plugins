#!/usr/bin/env node
// Copies shared/runner.mjs next to each coding-agent plugin's script.
// `--check` changes nothing and exits 1 when a copy differs from the source.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
export const COPIES = ["claude-code", "codex", "antigravity"].map((p) => join("plugins", p, "skills", p, "scripts", "runner.mjs"));

const source = readFileSync(join(root, "shared", "runner.mjs"), "utf8");
const check = process.argv.includes("--check");
const stale = [];
for (const rel of COPIES) {
  const path = join(root, rel);
  const same = existsSync(path) && readFileSync(path, "utf8") === source;
  if (same) continue;
  if (check) stale.push(rel);
  else {
    writeFileSync(path, source);
    console.log(`updated ${rel}`);
  }
}
if (stale.length) {
  console.error(`out of date with shared/runner.mjs (run make sync):\n  ${stale.join("\n  ")}`);
  process.exit(1);
}
