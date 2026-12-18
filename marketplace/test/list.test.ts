import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, withAdds } from "../tool/list.ts";

const REV = "8ed688b10c0ed65d3d6126ceeafd77a5fb65b1a7";
const SHA = "a".repeat(64);

function plugin(id: string, extra: Record<string, unknown> = {}) {
	return {
		sha256: SHA,
		rev: REV,
		path: `plugins/${id}`,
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
	test("each plugin carries what it adds, last; an entry file may not set it", () => {
		const b = build(root({ "plugins/alpha.json": plugin("alpha"), "plugins/zeta.json": plugin("zeta") }));
		const problems = withAdds(b, (e) => {
			if (e.id === "zeta") throw new Error("cannot fetch");
			return { commands: 1, settings: false, permissions: ["net"] };
		});
		expect(problems).toEqual(["plugins/zeta.json: cannot read what it adds: cannot fetch"]);
		const doc = JSON.parse(b.dist["plugins.json"] as string);
		expect(Object.keys(doc.plugins[0]).at(-1)).toBe("adds");
		expect(doc.plugins[0].adds).toEqual({ commands: 1, settings: false, permissions: ["net"] });
		expect(doc.plugins[1].adds).toBeUndefined();
		expect(build(root({ "plugins/alpha.json": plugin("alpha", { adds: {} }) })).problems).toEqual(["plugins/alpha.json: adds is not a known field"]);
	});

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

	const ids = (b: ReturnType<typeof build>) => JSON.parse(b.dist["plugins.json"] as string).plugins.map((p: { id: string }) => p.id);

	test("order.json puts its ids first, in its order; the rest follow by id", () => {
		const r = root({
			"plugins/alpha.json": plugin("alpha"),
			"plugins/beta.json": plugin("beta"),
			"plugins/gamma.json": plugin("gamma"),
			"plugins/delta.json": plugin("delta"),
			"order.json": { connectors: [], plugins: ["gamma", "alpha"] },
		});
		const b = build(r);
		expect(b.problems).toEqual([]);
		expect(ids(b)).toEqual(["gamma", "alpha", "beta", "delta"]);
		expect(b.entries.plugins.map((e) => e.id)).toEqual(["gamma", "alpha", "beta", "delta"]);
	});

	test("order.json may not name an id with no entry, or one twice", () => {
		const r = root({
			"plugins/alpha.json": plugin("alpha"),
			"order.json": { connectors: ["ghost"], plugins: ["alpha", "alpha"] },
		});
		const p = build(r).problems.join("\n");
		expect(p).toContain("order.json: connectors names ghost, which has no entry");
		expect(p).toContain("order.json: plugins names alpha twice");
	});

	test("order.json must be {connectors: [ids], plugins: [ids]}", () => {
		for (const bad of ["{ not json", { plugins: "alpha" }, { connectors: [1] }, { plugins: [], other: [] }]) {
			const r = root({ "plugins/alpha.json": plugin("alpha"), "order.json": bad });
			expect(build(r).problems.some((p) => p.startsWith("order.json:"))).toBe(true);
		}
	});

	test("without order.json the lists are sorted by id", () => {
		const r = root({ "plugins/beta.json": plugin("beta"), "plugins/alpha.json": plugin("alpha") });
		expect(ids(build(r))).toEqual(["alpha", "beta"]);
	});
});
