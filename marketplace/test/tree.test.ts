import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { staysInside, treeHash } from "../tool/tree.ts";
import vectors from "./fixtures/tree-hash-vectors.json";

type Entry = { kind: string; path: string; content?: string; target?: string; mode?: string };

function tmp(): string {
	return mkdtempSync(join(tmpdir(), "tree-"));
}

function lay(root: string, entries: Entry[]) {
	for (const e of entries) {
		const p = join(root, e.path);
		if (e.kind === "dir") mkdirSync(p);
		else if (e.kind === "file") {
			writeFileSync(p, e.content ?? "");
			if (e.mode) chmodSync(p, Number.parseInt(e.mode, 8));
		} else if (e.kind === "link") symlinkSync(e.target ?? "", p);
		else throw new Error(`unknown kind ${e.kind}`);
	}
}

describe("agentd-plugin-tree-v1", () => {
	test("the fixture is the app's 8 cases", () => {
		expect(vectors.format).toBe("agentd-plugin-tree-v1");
		expect(vectors.cases.length).toBe(8);
	});

	for (const c of vectors.cases) {
		test(`vector: ${c.name}`, () => {
			const root = tmp();
			lay(root, c.entries as Entry[]);
			expect(treeHash(root)).toBe(c.sha256);
		});
	}

	test("a link target must stay inside by its text", () => {
		expect(staysInside("skills/alias", "real")).toBe(true);
		expect(staysInside("skills/alias", "../plugin.json")).toBe(true);
		expect(staysInside("a/b/c", "../../x")).toBe(true);
		expect(staysInside("skills/alias", "../../x")).toBe(false);
		expect(staysInside("alias", "..")).toBe(false);
		expect(staysInside("alias", "/etc/passwd")).toBe(false);
		expect(staysInside("alias", "a\\..\\..\\x")).toBe(false);
	});

	test("links out of the folder are refused", () => {
		const d = tmp();
		writeFileSync(join(d, "outside.txt"), "secret");
		for (const [target, why] of [
			["../outside.txt", "leads outside"],
			[join(d, "outside.txt"), "leads outside"],
			["missing", "cannot be followed"],
		] as const) {
			const root = mkdtempSync(join(d, "plugin-"));
			writeFileSync(join(root, "plugin.json"), "{}");
			symlinkSync(target, join(root, "link"));
			expect(() => treeHash(root)).toThrow(why);
		}
		const root = mkdtempSync(join(d, "self-"));
		writeFileSync(join(root, "plugin.json"), "{}");
		symlinkSync(".", join(root, "here"));
		symlinkSync("here/..", join(root, "up"));
		expect(() => treeHash(root)).toThrow("leads outside");
	});

	test("a name with a newline or a backslash is refused", () => {
		for (const name of ["bad\nname", "bad\\name"]) {
			const root = tmp();
			writeFileSync(join(root, name), "x");
			expect(() => treeHash(root)).toThrow("control character or a backslash");
		}
	});

	test("a fifo is refused", () => {
		const root = tmp();
		execFileSync("mkfifo", [join(root, "pipe")]);
		expect(() => treeHash(root)).toThrow("not a regular file");
	});

	test("every file counts toward the limits", () => {
		const root = tmp();
		writeFileSync(join(root, "a"), "12345");
		mkdirSync(join(root, "b"));
		writeFileSync(join(root, "b", "c"), "67890");
		expect(() => treeHash(root, { bytes: 9, entries: 100 })).toThrow("MB");
		expect(() => treeHash(root, { bytes: 1000, entries: 2 })).toThrow("2 files");
		expect(treeHash(root, { bytes: 10, entries: 3 })).toMatch(/^[0-9a-f]{64}$/);
	});
});
