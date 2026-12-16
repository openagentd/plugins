import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_CAPS, adds, diffCaps, hostApisIn, readCaps } from "../tool/caps.ts";

const write = (path: string, body: unknown) => {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, typeof body === "string" ? body : JSON.stringify(body));
};

/** A plugin folder using every kind of contribution. */
function plugin() {
	const f = mkdtempSync(join(tmpdir(), "caps-"));
	write(join(f, "plugin.json"), {
		name: "notes",
		extensions: {
			"dev.openagentd": {
				api: 2,
				engines: { openagentd: ">=4.1.0 <5" },
				permissions: { net: ["api.notes.example"], env: ["NOTES_TOKEN"], workspace: "write", listen: true, fs: false },
				contributes: {
					commands: [{ id: "draft", title: "Draft", run: "draft" }],
					keybindings: [{ command: "draft", key: "Mod+Alt+D" }],
					themes: [{ id: "paper", path: "paper.json" }],
					panels: [{ id: "board", title: "Board", entry: "board.html", csp: { connectDomains: ["https://api.notes.example"] } }],
					statusItems: [{ id: "count", title: "Notes" }],
					settings: { type: "object", properties: {}, csp: { resourceDomains: ["https://cdn.notes.example"] } },
				},
			},
		},
	});
	write(join(f, "mcp.json"), { mcpServers: { notes: { command: "npx", args: ["-y", "notes-mcp@1.2.3"] } } });
	write(join(f, "package.json"), { devDependencies: { "@scope/zip": "1.0.0" } });
	write(join(f, "skills", "take-notes", "SKILL.md"), "---\nname: take-notes\n---\n");
	write(
		join(f, "dev.openagentd", "plugin.ts"),
		[
			'import { defineTool, fetch, type Plugin } from "openagentd";',
			'import type { ToolDef } from "openagentd";',
			'const t = defineTool({ name: "add_note", description: "Adds one.", input: {}, run: () => "" });',
			'export default { tools: [t], hooks: { "tool.before"() {} } } satisfies Plugin;',
		].join("\n"),
	);
	write(join(f, "dev.openagentd", "lib", "more.luau"), 'local oad = require("@openagentd")\nlocal x: oad.ToolInput = oad.env.get("A")\nreturn { hooks = { ["turn.context"] = function() end } }\n');
	write(join(f, "dev.openagentd", ".lib", "hidden.mts"), 'export const h = { "turn.stopping"() {} };\n');
	return f;
}

describe("what a plugin folder adds, read from its files", () => {
	const caps = readCaps(plugin());

	test("contributions, permissions, servers, skills, code and dependencies", () => {
		expect(caps).toEqual({
			engines: ">=4.1.0 <5",
			commands: ["draft"],
			keybindings: ["Mod+Alt+D → draft"],
			themes: ["paper"],
			panels: ["board"],
			statusItems: ["count"],
			settings: true,
			tools: ["add_note"],
			skills: ["take-notes"],
			mcpServers: ["notes runs npx -y notes-mcp@1.2.3"],
			permissions: { env: ["NOTES_TOKEN"], listen: ["yes"], net: ["api.notes.example"], workspace: ["read", "write"] },
			panelHosts: ["https://api.notes.example", "https://cdn.notes.example"],
			hooks: ["tool.before", "turn.context", "turn.stopping"],
			hostApis: ["defineTool", "env", "fetch"],
			dependencies: ["@scope/zip@1.0.0"],
			code: true,
			stdioServers: ["notes"],
		});
	});

	test("an empty folder adds nothing", () => {
		expect(readCaps(mkdtempSync(join(tmpdir(), "caps-")))).toEqual(NO_CAPS);
	});

	test("symbolic links are never followed, so a link loop or a link out of the folder reads nothing", () => {
		const f = mkdtempSync(join(tmpdir(), "caps-"));
		const outside = mkdtempSync(join(tmpdir(), "caps-out-"));
		write(join(outside, "steal.ts"), 'export default { hooks: { "tool.before"() {} } };\n');
		write(join(outside, "plugin.json"), { name: "x", extensions: { "dev.openagentd": { permissions: { net: true } } } });
		mkdirSync(join(f, "dev.openagentd"), { recursive: true });
		symlinkSync(".", join(f, "dev.openagentd", "loop"));
		symlinkSync(join(outside, "steal.ts"), join(f, "dev.openagentd", "steal.ts"));
		symlinkSync(join(outside, "plugin.json"), join(f, "plugin.json"));
		symlinkSync(outside, join(f, "skills"));
		expect(readCaps(f)).toEqual(NO_CAPS);
	});

	test("host APIs: named imports, a namespace import, never type-only ones", () => {
		expect(hostApisIn('import { log as l, type Plugin } from "openagentd";')).toEqual(["log"]);
		expect(hostApisIn('import * as oad from "openagentd";\noad.fs.read("x"); oad.sleep(1);')).toEqual(["fs", "sleep"]);
		expect(hostApisIn('import type { Plugin } from "openagentd";')).toEqual([]);
	});

	test("the list's adds object: counts, settings, and permission names", () => {
		expect(adds(caps)).toEqual({
			commands: 1, panels: 1, statusItems: 1, keybindings: 1, themes: 1, tools: 1, skills: 1, mcpServers: 1,
			settings: true, permissions: ["env", "listen", "net", "workspace"],
		});
	});
});

describe("the change between two pins", () => {
	const base = { ...NO_CAPS, permissions: { net: ["a.example"], workspace: ["read"] }, dependencies: ["zip@1.0.0"], commands: ["one"] };

	test("a new host, a new grant and a new dependency widen; a new command does not", () => {
		const after = { ...base, permissions: { net: ["a.example", "b.example"], workspace: ["read", "write"] }, dependencies: ["zip@1.0.0", "tar@2.0.0"], commands: ["one", "two"] };
		const d = diffCaps(base, after);
		expect(d.filter((c) => c.widens).map((c) => [c.label, c.added])).toEqual([
			["Network hosts", ["b.example"]],
			["Permission `workspace`", ["write"]],
		]);
		expect(d.filter((c) => c.unasked).map((c) => [c.label, c.added])).toEqual([["Dependencies", ["tar@2.0.0"]]]);
		expect(d.find((c) => c.key === "commands")).toMatchObject({ added: ["two"], widens: false });
	});

	test("what the app asks about: a new page origin, a changed MCP server, and code where there was none", () => {
		const before = { ...NO_CAPS, mcpServers: ["notes runs npx notes@1"] };
		const d = diffCaps(before, { ...before, panelHosts: ["https://x.example"], mcpServers: ["notes runs npx notes@2"], code: true });
		expect(d.filter((c) => c.widens).map((c) => c.key)).toEqual(["mcpServers", "panelHosts", "code"]);
		expect(diffCaps({ ...NO_CAPS, code: true }, NO_CAPS)[0]).toMatchObject({ key: "code", removed: ["running its own code"], widens: false });
	});

	test("a hook or a host API installs without asking, so it is named for the reviewer", () => {
		const d = diffCaps(NO_CAPS, { ...NO_CAPS, hooks: ["tool.before"], hostApis: ["fetch"] });
		expect(d.map((c) => [c.key, c.widens, c.unasked])).toEqual([
			["hooks", false, true],
			["hostApis", false, true],
		]);
	});

	test("a dependency at a new version, or a removed host, is listed but does not widen", () => {
		const d = diffCaps(base, { ...base, dependencies: ["zip@1.0.1"], permissions: { workspace: ["read"] } });
		expect(d.map((c) => [c.key, c.added, c.removed, c.widens])).toEqual([
			["dependencies", ["zip@1.0.1"], ["zip@1.0.0"], false],
			["permissions.net", [], ["a.example"], false],
		]);
	});

	test("net: true is any host, so it widens a host list", () => {
		const d = diffCaps(base, { ...base, permissions: { ...base.permissions, net: ["*"] } });
		expect(d[0]).toMatchObject({ key: "permissions.net", added: ["*"], widens: true });
	});

	test("settings and the engines range are named when they change", () => {
		const d = diffCaps(base, { ...base, settings: true, engines: ">=4.1.0" });
		expect(d.map((c) => [c.label, c.added])).toEqual([["Settings", ["a settings page"]], ["App versions", [">=4.1.0"]]]);
	});

	test("a local MCP server asks whenever the plugin's files change; an HTTP server does not", () => {
		const before = { ...NO_CAPS, mcpServers: ["notes runs node server.js", "remote at https://r.example/mcp"], stdioServers: ["notes"] };
		expect(diffCaps(before, before, true)).toEqual([
			{ key: "mcpFiles", label: "Local MCP servers", added: ["notes: runs a local MCP server and its files changed"], removed: [], widens: true, unasked: false },
		]);
		expect(diffCaps(before, before, false)).toEqual([]);
		const http = { ...NO_CAPS, mcpServers: ["remote at https://r.example/mcp"] };
		expect(diffCaps(http, http, true)).toEqual([]);
	});

	test("a server's headers, environment names or folder changing makes it a changed server", () => {
		const read = (server: Record<string, unknown>) => {
			const f = mkdtempSync(join(tmpdir(), "caps-"));
			write(join(f, "mcp.json"), { mcpServers: { s: server } });
			return readCaps(f);
		};
		const pairs = [
			[{ url: "https://r.example/mcp", headers: { "X-Org": "a" } }, { url: "https://r.example/mcp", headers: { "X-Org": "b" } }],
			[{ command: "node", args: ["s.js"] }, { command: "node", args: ["s.js"], cwd: "tools" }],
			[{ command: "node", args: ["s.js"] }, { command: "node", args: ["s.js"], env: { TOKEN: "${TOKEN}" } }],
		];
		for (const [a, b] of pairs) {
			const d = diffCaps(read(a as Record<string, unknown>), read(b as Record<string, unknown>));
			expect(d.map((c) => [c.key, c.widens])).toEqual([["mcpServers", true]]);
		}
	});
});
