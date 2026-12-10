import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FIRST_PARTY, pin } from "../tool/pin.ts";
import { treeHash } from "../tool/tree.ts";

const git = (cwd: string, ...args: string[]) =>
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" }).trim();

const OLD = { rev: "a".repeat(40), sha256: "b".repeat(64) };

/** This repository's layout in miniature: a plugin under plugins/, its entry pinned to an old commit. */
function repo(source = FIRST_PARTY) {
	const r = mkdtempSync(join(tmpdir(), "pin-"));
	git(r, "init", "--quiet", "-b", "main");
	mkdirSync(join(r, "plugins", "hello"), { recursive: true });
	mkdirSync(join(r, "marketplace", "plugins"), { recursive: true });
	writeFileSync(join(r, "plugins", "hello", "plugin.json"), JSON.stringify({ name: "hello", version: "0.1.0" }));
	const entry = { id: "hello", name: "Hello", description: "d", source, path: "plugins/hello", ...OLD, min_app: "4.0.0" };
	writeFileSync(join(r, "marketplace", "plugins", "hello.json"), `${JSON.stringify(entry, null, 2)}\n`);
	git(r, "add", ".");
	git(r, "commit", "--quiet", "-m", "one");
	return r;
}

const entryOf = (r: string) => JSON.parse(readFileSync(join(r, "marketplace", "plugins", "hello.json"), "utf8"));

describe("make pin", () => {
	test("pins a first-party plugin to HEAD with the fingerprint of its files there", () => {
		const r = repo();
		const before = readFileSync(join(r, "marketplace", "plugins", "hello.json"), "utf8");
		const got = pin(r, "hello");
		const head = git(r, "rev-parse", "HEAD");
		expect(got).toEqual({ rev: head, sha256: treeHash(join(r, "plugins", "hello")) });
		expect(entryOf(r)).toEqual({ ...JSON.parse(before), rev: head, sha256: got.sha256 });
		// Only the two values change; the rest of the file stays as written.
		const after = readFileSync(join(r, "marketplace", "plugins", "hello.json"), "utf8");
		expect(after.replace(head, OLD.rev).replace(got.sha256, OLD.sha256)).toBe(before);
	});

	test("refuses a plugin that lives in another repository", () => {
		const r = repo("https://github.com/someone/hello.git");
		expect(() => pin(r, "hello")).toThrow("hello comes from https://github.com/someone/hello.git: its author pins it");
		expect(entryOf(r)).toMatchObject(OLD);
	});

	test("refuses while the plugin's folder has uncommitted changes", () => {
		const r = repo();
		writeFileSync(join(r, "plugins", "hello", "README.md"), "not committed\n");
		expect(() => pin(r, "hello")).toThrow("plugins/hello has uncommitted changes: commit them first");
		expect(entryOf(r)).toMatchObject(OLD);
	});

	test("refuses an id with no entry", () => {
		expect(() => pin(repo(), "nope")).toThrow("no entry marketplace/plugins/nope.json");
	});
});
