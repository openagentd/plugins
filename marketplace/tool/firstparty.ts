// The gate for a pull request that changes a first-party plugin
// (plugins/<name>/), stricter than the one for a listed plugin, because a
// first-party plugin ships under OpenAgentd's name:
//
// - its reach may not widen (what the app asks the user about before an
//   update, plus hooks and dependencies, which it does not) unless a
//   maintainer labels the pull request `capability-change`;
// - every package.json pins each dependency to an exact version and has no
//   install scripts, workspaces, overrides or trusted dependencies;
// - no minified, vendored or compiled file is added or changed, and any other
//   binary file is named for the reviewer;
// - a change to its code comes with an added or changed test file.
//
// The plugin's files are read from git objects, never through `git archive`
// or a checkout, so the pull request's own .gitattributes cannot hide a file.
// CI runs this file from the base commit, like the summary, so a pull request
// cannot change its own gate.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { NO_CAPS, diffCaps, readCaps } from "./caps.ts";
import { isObj } from "./rules.ts";

export const LABEL = "capability-change";

const EXACT = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;
const INSTALL_SCRIPTS = ["preinstall", "install", "postinstall", "prepare", "prepack", "prepublish", "prepublishOnly"];
const NOT_ALLOWED_KEYS = ["workspaces", "overrides", "resolutions", "trustedDependencies"];
const CODE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|luau|py|sh)$|\/dev\.openagentd\/.*\.json$/;
const TEST_FILE = /\.test\.[a-z]+$/;
const VENDORED_DIR = /(^|\/)(node_modules|vendor|vendored|third_party)\//;
const MINIFIED_NAME = /\.min\.(js|mjs|cjs|css)$/;
const READABLE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs|luau|css|html)$/;
const COMPILED = /\.(wasm|node|so|dylib|dll|exe)$/;
const LONGEST_LINE = 1000;
/** A file longer than this whose lines average more than AVERAGE_LINE characters looks minified. */
const DENSE_FILE = 4000;
const AVERAGE_LINE = 200;

const git = (repo: string, args: string[], input?: string) =>
	execFileSync("git", args, { cwd: repo, input, maxBuffer: 512 << 20, stdio: ["pipe", "pipe", "ignore"] });

/** The files of plugins/<name> at `rev`, by path, read from git objects; symbolic links as their target text. */
type Snapshot = Map<string, { link: boolean; body: Buffer }>;

function snapshot(repo: string, rev: string, name: string): Snapshot {
	const out: Snapshot = new Map();
	const entries = git(repo, ["ls-tree", "-r", "-z", rev, "--", `plugins/${name}/`])
		.toString("utf8")
		.split("\0")
		.filter(Boolean)
		.map((line) => {
			const tab = line.indexOf("\t");
			const [mode, type, sha] = line.slice(0, tab).split(" ") as [string, string, string];
			return { mode, type, sha, path: line.slice(tab + 1) };
		})
		.filter((e) => e.type === "blob");
	if (!entries.length) return out;
	const raw = git(repo, ["cat-file", "--batch"], `${entries.map((e) => e.sha).join("\n")}\n`);
	let at = 0;
	for (const e of entries) {
		const nl = raw.indexOf(10, at);
		const size = Number(raw.subarray(at, nl).toString("utf8").split(" ")[2]);
		out.set(e.path, { link: e.mode === "120000", body: raw.subarray(nl + 1, nl + 1 + size) });
		at = nl + 1 + size + 1;
	}
	return out;
}

/** Writes `snap` into a new temporary folder; returns it and the plugin's folder in it. */
function materialise(snap: Snapshot, name: string): { tmp: string; folder: string } {
	const tmp = mkdtempSync(join(tmpdir(), "first-party-"));
	for (const [path, { link, body }] of snap) {
		const dest = join(tmp, path);
		mkdirSync(dirname(dest), { recursive: true });
		// A link is recreated as a link: readCaps never follows one.
		if (link) symlinkSync(body.toString("utf8"), dest);
		else writeFileSync(dest, body);
	}
	return { tmp, folder: join(tmp, "plugins", name) };
}

function capsAt(snap: Snapshot, name: string) {
	if (!snap.size) return NO_CAPS;
	const { tmp, folder } = materialise(snap, name);
	try {
		return readCaps(folder);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
}

/** Problems with each package.json in `snap`: inexact versions, install scripts, workspaces, overrides. Also run on listed plugins. */
export function packageProblems(snap: Snapshot): string[] {
	const p: string[] = [];
	for (const [file, { link, body }] of snap) {
		if (!/(^|\/)package\.json$/.test(file)) continue;
		if (link) {
			p.push(`${file}: a symbolic link; commit the file itself`);
			continue;
		}
		let pkg: unknown;
		try {
			pkg = JSON.parse(body.toString("utf8"));
		} catch {
			p.push(`${file} is not JSON`);
			continue;
		}
		if (!isObj(pkg)) {
			p.push(`${file} is not an object`);
			continue;
		}
		for (const kind of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
			const deps = pkg[kind];
			if (!isObj(deps)) continue;
			for (const [dep, v] of Object.entries(deps)) {
				if (!(typeof v === "string" && EXACT.test(v))) p.push(`${file}: ${kind} ${dep} must be an exact version like 1.2.3, not ${JSON.stringify(v)}`);
			}
		}
		const scripts = isObj(pkg.scripts) ? pkg.scripts : {};
		for (const s of INSTALL_SCRIPTS) if (s in scripts) p.push(`${file}: no install scripts (${s})`);
		for (const k of NOT_ALLOWED_KEYS) if (k in pkg) p.push(`${file}: no ${k}`);
	}
	return p;
}

/** `line` with each string literal emptied, so a long description is not taken for minified code. */
const withoutStrings = (line: string) => line.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');

/** Why `text` looks minified, or null. */
export function minified(text: string): string | null {
	const lines = text.split("\n");
	const long = lines.find((l) => l.length > LONGEST_LINE && withoutStrings(l).length > LONGEST_LINE / 5);
	if (long) return `a line of ${long.length} characters looks minified`;
	const average = text.length / lines.length;
	if (text.length > DENSE_FILE && average > AVERAGE_LINE) return `lines of ${Math.round(average)} characters on average look minified`;
	return null;
}

/** A problem with a changed file, a note for the reviewer, or neither. */
function fileFinding(file: string, entry: { link: boolean; body: Buffer } | undefined): { problem?: string; warning?: string } {
	if (VENDORED_DIR.test(file)) return { problem: `${file}: no vendored code; declare the dependency in package.json instead` };
	if (MINIFIED_NAME.test(file)) return { problem: `${file}: no minified code` };
	if (COMPILED.test(file)) return { problem: `${file}: no compiled code; commit its source` };
	if (!entry || entry.link) return {};
	if (entry.body.subarray(0, 8000).includes(0)) return { warning: `${file}: a binary file; review it by hand` };
	if (!READABLE.test(file)) return {};
	const why = minified(entry.body.toString("utf8"));
	return why ? { problem: `${file}: ${why}; commit readable code` } : {};
}

export type GateResult = { problems: string[]; warnings: string[]; notes: string[] };

/** The gate for the pull request at HEAD of `repo`, based on `base`; `labelled` when it carries the capability-change label. */
export function firstPartyGate(repo: string, base: string, labelled: boolean): GateResult {
	const problems: string[] = [];
	const warnings: string[] = [];
	const notes: string[] = [];
	const changed = new Map<string, { status: string; file: string }[]>();
	for (const line of git(repo, ["diff", "--name-status", "--no-renames", `${base}...HEAD`, "--", "plugins/"]).toString("utf8").split("\n").filter(Boolean)) {
		const [status, file] = line.split("\t") as [string, string];
		const m = /^plugins\/([^/]+)\//.exec(file);
		if (!m) continue;
		const name = m[1] as string;
		changed.set(name, [...(changed.get(name) ?? []), { status, file }]);
	}
	for (const [name, files] of [...changed].sort(([a], [b]) => (a < b ? -1 : 1))) {
		const after = snapshot(repo, "HEAD", name);
		if (!after.size) {
			notes.push(`plugins/${name}: removed`);
			continue;
		}
		// The pull request changes a file of this plugin, so its fingerprint changes.
		const gated = diffCaps(capsAt(snapshot(repo, base, name), name), capsAt(after, name), true).filter((c) => c.widens || (c.unasked && c.key !== "hostApis"));
		for (const c of gated) {
			const line = `plugins/${name}: ${c.label} widens: adds ${c.added.join(", ")}`;
			if (labelled) notes.push(`${line} (allowed by the ${LABEL} label)`);
			else problems.push(`${line}; a maintainer must add the ${LABEL} label`);
		}
		problems.push(...packageProblems(after));
		for (const f of files) {
			if (f.status === "D") continue;
			const { problem, warning } = fileFinding(f.file, after.get(f.file));
			if (problem) problems.push(problem);
			if (warning) warnings.push(warning);
		}
		const isTest = (f: string) => TEST_FILE.test(f) || f.startsWith(`plugins/${name}/test/`);
		const code = files.filter((f) => CODE.test(f.file) && !isTest(f.file));
		if (code.length && !files.some((f) => f.status !== "D" && TEST_FILE.test(f.file))) {
			problems.push(`plugins/${name}: the code changes (${code.map((f) => f.file).join(", ")}) need an added or changed test file (*.test.*)`);
		}
		if (!gated.length) notes.push(`plugins/${name}: its reach does not widen`);
	}
	if (!changed.size) notes.push("No first-party plugin changes in this pull request.");
	return { problems, warnings, notes };
}
