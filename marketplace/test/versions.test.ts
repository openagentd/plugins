import { describe, expect, test } from "bun:test";
import { FEATURE_SINCE, enginesAllow, featuresUsed, versionParts, versionProblems } from "../tool/versions.ts";

const manifest = (dev: Record<string, unknown>) => ({ name: "notes", extensions: { "dev.openagentd": { api: 2, ...dev } } });

describe("the engines comparator, as the app reads it", () => {
	test("versions of one to three numbers; a suffix is ignored", () => {
		expect(versionParts("4")).toEqual([4, 0, 0]);
		expect(versionParts("4.1")).toEqual([4, 1, 0]);
		expect(versionParts("4.1.2-beta.1")).toEqual([4, 1, 2]);
		expect(versionParts("4.1.2.3")).toBeNull();
		expect(versionParts("v4")).toBeNull();
	});

	test("every comparator must hold; a bare version means >=", () => {
		expect(enginesAllow(">=4.1.0 <5", "4.1.0")).toBe(true);
		expect(enginesAllow(">=4.1.0 <5", "4.9.9")).toBe(true);
		expect(enginesAllow(">=4.1.0 <5", "5.0.0")).toBe(false);
		expect(enginesAllow(">=4.1.0 <5", "4.0.9")).toBe(false);
		expect(enginesAllow("4.1", "4.1.0")).toBe(true);
		expect(enginesAllow("4.1", "4.0.0")).toBe(false);
		expect(enginesAllow(">4.1.0", "4.1.0")).toBe(false);
		expect(enginesAllow("<=4.1.0", "4.1.0")).toBe(true);
		expect(enginesAllow("=4.1.0", "4.1.1")).toBe(false);
	});

	test("a range the app would refuse throws", () => {
		expect(() => enginesAllow("", "4.0.0")).toThrow("empty");
		expect(() => enginesAllow("^4.1", "4.1.0")).toThrow("not a version comparator");
		expect(() => enginesAllow(">=4.1.0 || <3", "4.1.0")).toThrow("not a version comparator");
	});
});

describe("min_app against the manifest", () => {
	test("the feature table names keybindings and themes from 4.1.0", () => {
		expect(FEATURE_SINCE).toEqual({ "contributes.keybindings": "4.1.0", "contributes.themes": "4.1.0" });
		expect(featuresUsed(manifest({ contributes: { commands: [], themes: [] } }))).toEqual(["contributes.themes"]);
		expect(featuresUsed({ name: "x" })).toEqual([]);
	});

	test("min_app must be inside the engines range", () => {
		const m = manifest({ engines: { openagentd: ">=4.1.0 <5" } });
		expect(versionProblems({ min_app: "4.1.0" }, m)).toEqual([]);
		expect(versionProblems({ min_app: "4.0.0" }, m)).toEqual(["min_app 4.0.0 is outside the app versions plugin.json names (>=4.1.0 <5)"]);
		expect(versionProblems({}, m)).toEqual(["min_app is required: plugin.json names the app versions >=4.1.0 <5"]);
		expect(versionProblems({ min_app: "4.1.0" }, manifest({ engines: { openagentd: "~4" } }))[0]).toContain("is not a version comparator");
		expect(versionProblems({ min_app: "4.1.0" }, manifest({ engines: { openagentd: 4 } }))[0]).toContain("must be a string");
	});

	test("keybindings and themes need min_app 4.1.0 or newer", () => {
		const m = manifest({ contributes: { keybindings: [{ command: "a", key: "Mod+K" }], themes: [] } });
		expect(versionProblems({ min_app: "4.1.0" }, m)).toEqual([]);
		expect(versionProblems({ min_app: "4.0.0" }, m)).toEqual([
			"plugin.json uses contributes.keybindings, which needs min_app 4.1.0 or newer",
			"plugin.json uses contributes.themes, which needs min_app 4.1.0 or newer",
		]);
		expect(versionProblems({}, m)).toHaveLength(2);
	});

	test("a manifest with neither asks nothing of min_app", () => {
		expect(versionProblems({}, manifest({ contributes: { commands: [] } }))).toEqual([]);
	});
});
