import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Checkouts, pinProblems } from "../tool/fetch.ts";
import { treeHash } from "../tool/tree.ts";

const git = (cwd: string, ...args: string[]) =>
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" }).trim();

/** A local repository with one plugin in `hello/`; returns its file:// URL, commit and the plugin's fingerprint. */
function repo() {
	const r = mkdtempSync(join(tmpdir(), "src-"));
	git(r, "init", "--quiet", "-b", "main");
	mkdirSync(join(r, "hello"));
	writeFileSync(join(r, "hello", "plugin.json"), JSON.stringify({ name: "hello", version: "0.1.0" }));
	writeFileSync(join(r, "hello", "README.md"), "hi\n");
	git(r, "add", ".");
	git(r, "commit", "--quiet", "-m", "one");
	const rev = git(r, "rev-parse", "HEAD");
	const sha = treeHash(join(r, "hello"));
	// A later commit changes the plugin; the pin still names the first one.
	writeFileSync(join(r, "hello", "README.md"), "changed\n");
	git(r, "commit", "--quiet", "-am", "two");
	return { url: `file://${r}`, rev, sha };
}

describe("checking a plugin's pins against its source", () => {
	const { url, rev, sha } = repo();
	const entry = (over: Record<string, unknown> = {}) => ({ id: "hello", source: url, path: "hello", rev, sha256: sha, ...over });
	const checkouts = new Checkouts();

	test("the pinned commit matches", () => {
		expect(pinProblems(entry(), checkouts)).toEqual([]);
	});

	test("a wrong fingerprint fails and names the right one", () => {
		expect(pinProblems(entry({ sha256: "0".repeat(64) }), checkouts)).toEqual([`sha256 does not match the folder at ${rev}: it is ${sha}`]);
	});

	test("the id must be the manifest's name", () => {
		expect(pinProblems(entry({ id: "other" }), checkouts)).toEqual([`id must equal the manifest's name ("hello")`]);
	});

	test("a missing path or commit fails", () => {
		expect(pinProblems(entry({ path: "nope" }), checkouts)[0]).toContain("does not exist");
		expect(pinProblems(entry({ rev: "1".repeat(40) }), checkouts)[0]).toContain("cannot fetch");
	});

	test("the repository root as the plugin has no manifest here", () => {
		expect(pinProblems(entry({ path: undefined }), checkouts)).toContain("no readable plugin.json in the plugin folder");
	});
});

describe("a listed plugin's package.json", () => {
	const r = mkdtempSync(join(tmpdir(), "src-"));
	git(r, "init", "--quiet", "-b", "main");
	writeFileSync(join(r, "plugin.json"), JSON.stringify({ name: "pkg" }));
	mkdirSync(join(r, "sub"));
	writeFileSync(join(r, "sub", "package.json"), JSON.stringify({ dependencies: { a: "^1.0.0", b: "2.0.0" }, scripts: { postinstall: "x", test: "y" }, overrides: {} }));
	git(r, "add", ".");
	git(r, "commit", "--quiet", "-m", "one");
	const pins = { id: "pkg", source: `file://${r}`, rev: git(r, "rev-parse", "HEAD"), sha256: treeHash(r) };

	test("inexact versions, install scripts and overrides fail, in nested folders too", () => {
		expect(pinProblems(pins, new Checkouts())).toEqual([
			'sub/package.json: dependencies a must be an exact version like 1.2.3, not "^1.0.0"',
			"sub/package.json: no install scripts (postinstall)",
			"sub/package.json: no overrides",
		]);
	});
});

describe("the app versions an entry claims, against its manifest", () => {
	const r = mkdtempSync(join(tmpdir(), "src-"));
	git(r, "init", "--quiet", "-b", "main");
	const dev = { api: 2, engines: { openagentd: ">=4.1.0 <5" }, contributes: { commands: [{ id: "go", title: "Go", run: "go" }], keybindings: [{ command: "go", key: "Mod+Alt+G" }] } };
	writeFileSync(join(r, "plugin.json"), JSON.stringify({ name: "keys", extensions: { "dev.openagentd": dev } }));
	git(r, "add", ".");
	git(r, "commit", "--quiet", "-m", "one");
	const pins = { id: "keys", source: `file://${r}`, rev: git(r, "rev-parse", "HEAD"), sha256: treeHash(r) };
	const checkouts = new Checkouts();

	test("min_app inside the range and new enough for keybindings passes", () => {
		expect(pinProblems({ ...pins, min_app: "4.1.0" }, checkouts)).toEqual([]);
	});

	test("an older min_app fails on both counts", () => {
		expect(pinProblems({ ...pins, min_app: "4.0.0" }, checkouts)).toEqual([
			"min_app 4.0.0 is outside the app versions plugin.json names (>=4.1.0 <5)",
			"plugin.json uses contributes.keybindings, which needs min_app 4.1.0 or newer",
		]);
	});
});
