// The gate for a pull request that changes a first-party plugin
// (plugins/<name>/), stricter than the one for a listed plugin, because a
// first-party plugin ships under OpenAgentd's name:
//
// - its reach may not widen (permissions, network hosts, environment
//   variables, hooks, MCP servers, dependencies) unless a maintainer labels
//   the pull request `capability-change`;
// - package.json pins every dependency to an exact version and runs no
//   install scripts, and no minified or vendored file is added or changed;
// - a change to its code comes with a change to its tests.
//
// CI runs this file from the base commit, like the summary, so a pull request
// cannot change its own gate.

import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_CAPS, diffCaps, readCaps } from "./caps.ts";
import { isObj } from "./rules.ts";

export const LABEL = "capability-change";

const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall", "prepare", "prepack", "prepublish", "prepublishOnly"];
const CODE = /\.(ts|js|mjs|cjs|luau|py|sh)$/;
const VENDORED_DIR = /(^|\/)(node_modules|vendor|vendored|third_party)\//;
const MINIFIED_NAME = /\.min\.(js|mjs|cjs|css)$/;
const LONGEST_LINE = 1000;

const git = (repo: string, ...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 64 << 20 });

/** plugins/<name> as it is at `rev`, in a new temporary folder, or null when it does not exist there. */
function folderAt(repo: string, rev: string, name: string): string | null {
	if (!git(repo, "ls-tree", "--name-only", rev, `plugins/${name}`).trim()) return null;
	const dest = mkdtempSync(join(tmpdir(), "first-party-"));
	const tar = execFileSync("git", ["archive", "--format=tar", rev, `plugins/${name}`], { cwd: repo, maxBuffer: 256 << 20 });
	execFileSync("tar", ["-x", "-C", dest], { input: tar });
	return join(dest, "plugins", name);
}

function packageProblems(repo: string, name: string): string[] {
	let text: string;
	try {
		text = git(repo, "show", `HEAD:plugins/${name}/package.json`);
	} catch {
		return [];
	}
	let pkg: unknown;
	try {
		pkg = JSON.parse(text);
	} catch {
		return [`plugins/${name}/package.json is not JSON`];
	}
	if (!isObj(pkg)) return [`plugins/${name}/package.json is not an object`];
	const p: string[] = [];
	for (const kind of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
		const deps = pkg[kind];
		if (!isObj(deps)) continue;
		for (const [dep, v] of Object.entries(deps)) {
			if (!(typeof v === "string" && EXACT.test(v))) p.push(`plugins/${name}/package.json: ${kind} ${dep} must be an exact version like 1.2.3, not ${JSON.stringify(v)}`);
		}
	}
	const scripts = isObj(pkg.scripts) ? pkg.scripts : {};
	for (const s of INSTALL_SCRIPTS) if (s in scripts) p.push(`plugins/${name}/package.json: no install scripts (${s})`);
	return p;
}

function vendoredProblem(repo: string, file: string): string | null {
	if (VENDORED_DIR.test(file)) return `${file}: no vendored code; declare the dependency in package.json instead`;
	if (MINIFIED_NAME.test(file)) return `${file}: no minified code`;
	if (!/\.(js|mjs|cjs|ts|css)$/.test(file)) return null;
	const longest = git(repo, "show", `HEAD:${file}`)
		.split("\n")
		.reduce((n: number, l: string) => Math.max(n, l.length), 0);
	return longest > LONGEST_LINE ? `${file}: a line of ${longest} characters looks minified; commit readable code` : null;
}

export type GateResult = { problems: string[]; notes: string[] };

/** The gate for the pull request at HEAD of `repo`, based on `base`; `labelled` when it carries the capability-change label. */
export function firstPartyGate(repo: string, base: string, labelled: boolean): GateResult {
	const problems: string[] = [];
	const notes: string[] = [];
	const changed = new Map<string, { status: string; file: string }[]>();
	for (const line of git(repo, "diff", "--name-status", "--no-renames", `${base}...HEAD`, "--", "plugins/").split("\n").filter(Boolean)) {
		const [status, file] = line.split("\t") as [string, string];
		const m = /^plugins\/([^/]+)\//.exec(file);
		if (!m) continue;
		const name = m[1] as string;
		changed.set(name, [...(changed.get(name) ?? []), { status, file }]);
	}
	for (const [name, files] of [...changed].sort(([a], [b]) => (a < b ? -1 : 1))) {
		const after = folderAt(repo, "HEAD", name);
		if (!after) {
			notes.push(`plugins/${name}: removed`);
			continue;
		}
		const before = folderAt(repo, base, name);
		const widened = diffCaps(before ? readCaps(before) : NO_CAPS, readCaps(after)).filter((c) => c.widens && c.key !== "hostApis");
		for (const c of widened) {
			const line = `plugins/${name}: ${c.label} widens: adds ${c.added.join(", ")}`;
			if (labelled) notes.push(`${line} (allowed by the ${LABEL} label)`);
			else problems.push(`${line}; a maintainer must add the ${LABEL} label`);
		}
		problems.push(...packageProblems(repo, name));
		for (const f of files) {
			if (f.status === "D") continue;
			const v = vendoredProblem(repo, f.file);
			if (v) problems.push(v);
		}
		const inTests = (f: string) => f.startsWith(`plugins/${name}/test/`);
		const code = files.filter((f) => CODE.test(f.file) && !inTests(f.file));
		if (code.length && !files.some((f) => inTests(f.file))) {
			problems.push(`plugins/${name}: the code changes (${code.map((f) => f.file).join(", ")}) need a change under plugins/${name}/test/`);
		}
		if (!widened.length) notes.push(`plugins/${name}: its reach does not widen`);
	}
	if (!changed.size) notes.push("No first-party plugin changes in this pull request.");
	return { problems, notes };
}
