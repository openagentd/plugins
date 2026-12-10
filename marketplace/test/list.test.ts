import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, staleDist } from "../tool/list.ts";

const REV = "8ed688b10c0ed65d3d6126ceeafd77a5fb65b1a7";
const SHA = "a".repeat(64);

function plugin(id: string, extra: Record<string, unknown> = {}) {
	return {
		sha256: SHA,
		rev: REV,
		path: id,
		source: "https://github.com/openagentd/plugins.git",
		description: `The ${id} plugin.`,
		name: id.toUpperCase(),
		id,
		...extra,
	};
}

function root(files: Record<string, unknown>): string {
	const r = mkdtempSync(join(tmpdir(), "mkt-"));
	mkdirSync(join(r, "connectors"));
	mkdirSync(join(r, "plugins"));
	for (const [path, v] of Object.entries(files)) writeFileSync(join(r, path), typeof v === "string" ? v : JSON.stringify(v));
	return r;
}

describe("building the lists", () => {
	test("entries are sorted by id with fields in the contract's order", () => {
		const r = root({ "plugins/zeta.json": plugin("zeta"), "plugins/alpha.json": plugin("alpha") });
		const b = build(r);
		expect(b.problems).toEqual([]);
		const doc = JSON.parse(b.dist["plugins.json"] as string);
		expect(doc.version).toBe(1);
		expect(doc.plugins.map((p: { id: string }) => p.id)).toEqual(["alpha", "zeta"]);
		expect(Object.keys(doc.plugins[0])).toEqual(["id", "name", "description", "source", "path", "rev", "sha256"]);
		expect(JSON.parse(b.dist["connectors.json"] as string)).toEqual({ version: 1, connectors: [] });
		expect(build(r).dist).toEqual(b.dist);
	});

	test("a file must be named after its id, and an id is used once", () => {
		const r = root({ "plugins/alpha.json": plugin("alpha"), "plugins/other.json": plugin("alpha") });
		const p = build(r).problems.join("\n");
		expect(p).toContain("plugins/other.json: the file must be named after its id (alpha.json)");
		expect(p).toContain("id alpha is used twice");
	});

	test("bad JSON, a bad entry and a stray file each fail, and are left out", () => {
		const r = root({
			"plugins/broken.json": "{ not json",
			"plugins/bad.json": plugin("bad", { rev: "main" }),
			"plugins/notes.txt": "x",
		});
		const b = build(r);
		expect(b.problems.length).toBe(3);
		expect(JSON.parse(b.dist["plugins.json"] as string).plugins).toEqual([]);
	});

	test("dist is stale until it holds exactly the build", () => {
		const r = root({ "plugins/alpha.json": plugin("alpha") });
		const b = build(r);
		expect(staleDist(r, b)).toEqual(["dist/connectors.json", "dist/plugins.json"]);
		mkdirSync(join(r, "dist"));
		for (const [f, body] of Object.entries(b.dist)) writeFileSync(join(r, "dist", f), body);
		expect(staleDist(r, b)).toEqual([]);
		writeFileSync(join(r, "dist", "plugins.json"), `${b.dist["plugins.json"]} `);
		expect(staleDist(r, b)).toEqual(["dist/plugins.json"]);
	});
});
