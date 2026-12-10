// `make pin PLUGIN=<id>`: point a first-party plugin's entry at HEAD.
//
// A pin has to name a commit that holds the plugin's files, so a change to a
// plugin under plugins/ is pinned after it is committed (on main, once it is
// merged). The fingerprint is taken from a fresh fetch of that commit, the
// way `agentd plugin add --rev` installs it, never from the working tree.

import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchCommit } from "./fetch.ts";
import { treeHash } from "./tree.ts";

/** The source every first-party entry names. */
export const FIRST_PARTY = "https://github.com/openagentd/plugins.git";

const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

/** Sets the entry `id`'s `rev` to HEAD of `repo` and its `sha256` to the plugin's fingerprint there. */
export function pin(repo: string, id: string): { rev: string; sha256: string } {
	const file = join(repo, "marketplace", "plugins", `${id}.json`);
	if (!existsSync(file)) throw new Error(`no entry marketplace/plugins/${id}.json`);
	const text = readFileSync(file, "utf8");
	const entry = JSON.parse(text) as { source?: unknown; path?: unknown };
	if (entry.source !== FIRST_PARTY) throw new Error(`${id} comes from ${String(entry.source)}: its author pins it`);
	const path = typeof entry.path === "string" ? entry.path : ".";
	if (git(repo, "status", "--porcelain", "--", path)) throw new Error(`${path} has uncommitted changes: commit them first`);
	const rev = git(repo, "rev-parse", "HEAD");
	const checkout = join(mkdtempSync(join(tmpdir(), "pin-")), "c");
	fetchCommit(`file://${repo}`, rev, checkout);
	const sha256 = treeHash(join(checkout, path));
	const pinned = text.replace(/("rev":\s*")[0-9a-f]+(")/, `$1${rev}$2`).replace(/("sha256":\s*")[0-9a-f]+(")/, `$1${sha256}$2`);
	writeFileSync(file, pinned);
	return { rev, sha256 };
}
