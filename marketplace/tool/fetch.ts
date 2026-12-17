// Checks a plugin entry against its source, the way `agentd plugin add
// --rev --sha256` installs it: fetch exactly that commit into a new
// repository, select `path`, then compare the manifest's name and the
// fingerprint.

import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { packageProblems } from "./firstparty.ts";
import { type Obj, isObj } from "./rules.ts";
import { treeHash } from "./tree.ts";
import { versionProblems } from "./versions.ts";

const TIMEOUT_MS = 5 * 60_000;

/** The environment for git: no git context from an enclosing hook, and never a prompt. */
function gitEnv(): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("GIT_")) env[k] = v;
	env.GIT_TERMINAL_PROMPT = "0";
	return env;
}

function git(args: string[]): string {
	try {
		return execFileSync("git", args, { env: gitEnv(), timeout: TIMEOUT_MS, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
	} catch (e) {
		const err = e as { stderr?: string; message: string };
		throw new Error((err.stderr || err.message).trim().split("\n").slice(-2).join(" "));
	}
}

/** A new repository at `dest` holding exactly commit `rev` of `url`, checked out. */
export function fetchCommit(url: string, rev: string, dest: string): void {
	git(["init", "--quiet", `--object-format=${rev.length === 64 ? "sha256" : "sha1"}`, dest]);
	git(["-C", dest, "fetch", "--depth", "1", "--quiet", "--no-tags", "--", url, rev]);
	git(["-C", dest, "-c", "advice.detachedHead=false", "checkout", "--quiet", "FETCH_HEAD"]);
	const head = git(["-C", dest, "rev-parse", "HEAD"]).trim();
	if (head !== rev) throw new Error(`fetched commit ${head}, not ${rev}`);
}

/** Fetches each (source, rev) once per run. */
export class Checkouts {
	private done = new Map<string, string | Error>();
	constructor(private base = mkdtempSync(join(tmpdir(), "marketplace-"))) {}

	get(url: string, rev: string): string {
		const key = `${url} ${rev}`;
		if (!this.done.has(key)) {
			const dest = join(this.base, String(this.done.size));
			try {
				fetchCommit(url, rev, dest);
				this.done.set(key, dest);
			} catch (e) {
				this.done.set(key, e as Error);
			}
		}
		const got = this.done.get(key) as string | Error;
		if (got instanceof Error) throw got;
		return got;
	}
}

/** Problems with a plugin entry's pins; empty when the source at `rev` matches. */
export function pinProblems(e: Obj, checkouts: Checkouts): string[] {
	let repo: string;
	try {
		repo = checkouts.get(String(e.source), String(e.rev));
	} catch (err) {
		return [`cannot fetch ${e.source} at ${e.rev}: ${(err as Error).message}`];
	}
	let folder = repo;
	if (typeof e.path === "string") {
		const real = join(repo, e.path);
		if (!existsSync(real)) return [`path ${e.path} does not exist at ${e.rev}`];
		folder = realpathSync(real);
		if (!folder.startsWith(realpathSync(repo) + sep)) return [`path ${e.path} leads outside the source`];
		if (!statSync(folder).isDirectory()) return [`path ${e.path} is not a folder`];
	}
	const problems: string[] = [];
	const manifest = join(folder, "plugin.json");
	let name: unknown;
	try {
		const m: unknown = JSON.parse(readFileSync(manifest, "utf8"));
		name = isObj(m) ? m.name : undefined;
		if (isObj(m)) problems.push(...versionProblems(e, m));
	} catch {
		problems.push("no readable plugin.json in the plugin folder");
	}
	if (name !== undefined && name !== e.id) problems.push(`id must equal the manifest's name (${JSON.stringify(name)})`);
	problems.push(...packageProblems(packageFiles(folder)));
	try {
		const sha = treeHash(folder);
		if (sha !== e.sha256) problems.push(`sha256 does not match the folder at ${e.rev}: it is ${sha}`);
	} catch (err) {
		problems.push(`cannot fingerprint the folder: ${(err as Error).message}`);
	}
	return problems;
}

/** Every package.json under `folder`, outside .git, by its path in the folder. */
function packageFiles(folder: string) {
	const out = new Map<string, { link: boolean; body: Buffer }>();
	for (const rel of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
		const path = rel.split(sep).join("/");
		if (!/(^|\/)package\.json$/.test(path) || /(^|\/)\.git\//.test(path)) continue;
		const link = lstatSync(join(folder, rel)).isSymbolicLink();
		out.set(path, { link, body: link ? Buffer.alloc(0) : readFileSync(join(folder, rel)) });
	}
	return out;
}
