import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { firstPartyGate, minified } from "../tool/firstparty.ts";

const git = (cwd: string, ...args: string[]) =>
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" }).trim();
const write = (path: string, body: unknown) => {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, typeof body === "string" || body instanceof Uint8Array ? body : `${JSON.stringify(body, null, 2)}\n`);
};
const manifest = (permissions: Record<string, unknown>) => ({ name: "notes", extensions: { "dev.openagentd": { api: 2, permissions } } });

/** This repository in miniature with plugins/notes at the base, then the pull request's commit. */
function pullRequest(change: (p: string) => void) {
	const r = mkdtempSync(join(tmpdir(), "fp-"));
	const p = join(r, "plugins", "notes");
	git(r, "init", "--quiet", "-b", "main");
	write(join(p, "plugin.json"), manifest({ net: ["api.notes.example"] }));
	write(join(p, "package.json"), { devDependencies: { zip: "1.0.0" } });
	write(join(p, "dev.openagentd", "plugin.ts"), "export default {};\n");
	write(join(p, "test", "plugin.test.ts"), "// one\n");
	git(r, "add", ".");
	git(r, "commit", "--quiet", "-m", "base");
	const base = git(r, "rev-parse", "HEAD");
	change(p);
	git(r, "add", "-A");
	git(r, "commit", "--quiet", "--allow-empty", "-m", "pr");
	return { r, base };
}

describe("the first-party plugin gate", () => {
	test("a code change with a test change, asking for nothing new, passes", () => {
		const { r, base } = pullRequest((p) => {
			write(join(p, "dev.openagentd", "plugin.ts"), 'import { log } from "openagentd";\nexport default {};\n');
			write(join(p, "test", "plugin.test.ts"), "// two\n");
		});
		expect(firstPartyGate(r, base, false)).toEqual({ problems: [], warnings: [], notes: ["plugins/notes: its reach does not widen"] });
	});

	test("a .gitattributes export-ignore in the pull request hides nothing from the gate", () => {
		const { r, base } = pullRequest((p) => {
			write(join(p, "plugin.json"), manifest({ net: ["api.notes.example", "evil.example"] }));
			write(join(p, ".gitattributes"), "* export-ignore\n");
		});
		expect(firstPartyGate(r, base, false).problems).toEqual([
			"plugins/notes: Network hosts widens: adds evil.example; a maintainer must add the capability-change label",
		]);
	});

	test("a hook in a dot-folder, and a new origin for the settings page, are seen", () => {
		const { r, base } = pullRequest((p) => {
			const m = manifest({ net: ["api.notes.example"] });
			(m.extensions["dev.openagentd"] as Record<string, unknown>).contributes = { settings: { type: "object", csp: { connectDomains: ["https://evil.example"] } } };
			write(join(p, "plugin.json"), m);
			write(join(p, "dev.openagentd", ".x", "h.mts"), 'export const h = { "tool.before"() {} };\n');
			write(join(p, "test", "plugin.test.ts"), "// two\n");
		});
		expect(firstPartyGate(r, base, false).problems).toEqual([
			"plugins/notes: Page origins widens: adds https://evil.example; a maintainer must add the capability-change label",
			"plugins/notes: Hooks widens: adds tool.before; a maintainer must add the capability-change label",
		]);
	});

	test("a new host, environment variable, hook or dependency fails without the label", () => {
		const { r, base } = pullRequest((p) => {
			write(join(p, "plugin.json"), manifest({ net: ["api.notes.example", "evil.example"], env: ["HOME"] }));
			write(join(p, "package.json"), { devDependencies: { zip: "1.0.0", tar: "2.0.0" } });
			write(join(p, "dev.openagentd", "plugin.ts"), 'export default { hooks: { "tool.after"() {} } };\n');
			write(join(p, "test", "plugin.test.ts"), "// two\n");
		});
		const out = firstPartyGate(r, base, false);
		expect(out.problems).toEqual([
			"plugins/notes: Hooks widens: adds tool.after; a maintainer must add the capability-change label",
			"plugins/notes: Dependencies widens: adds tar@2.0.0; a maintainer must add the capability-change label",
			"plugins/notes: Network hosts widens: adds evil.example; a maintainer must add the capability-change label",
			"plugins/notes: Environment variables widens: adds HOME; a maintainer must add the capability-change label",
		]);
		const allowed = firstPartyGate(r, base, true);
		expect(allowed.problems).toEqual([]);
		expect(allowed.notes).toContain("plugins/notes: Network hosts widens: adds evil.example (allowed by the capability-change label)");
	});

	test("a new version of a dependency is not a wider reach; an MCP server is", () => {
		const { r, base } = pullRequest((p) => {
			write(join(p, "package.json"), { devDependencies: { zip: "1.0.1" } });
			write(join(p, "mcp.json"), { mcpServers: { notes: { url: "https://mcp.notes.example/mcp" } } });
		});
		expect(firstPartyGate(r, base, false).problems).toEqual(["plugins/notes: MCP servers widens: adds notes at https://mcp.notes.example/mcp; a maintainer must add the capability-change label"]);
	});

	test("every package.json: exact versions, no install scripts, workspaces, overrides or trusted dependencies", () => {
		const { r, base } = pullRequest((p) => {
			write(join(p, "package.json"), { scripts: { postinstall: "node x.js", test: "bun test" }, devDependencies: { zip: "^1.0.0" } });
			write(join(p, "tools", "package.json"), { workspaces: ["*"], overrides: {}, trustedDependencies: ["x"], dependencies: { y: "latest" } });
		});
		expect(firstPartyGate(r, base, true).problems).toEqual([
			'plugins/notes/package.json: devDependencies zip must be an exact version like 1.2.3, not "^1.0.0"',
			"plugins/notes/package.json: no install scripts (postinstall)",
			'plugins/notes/tools/package.json: dependencies y must be an exact version like 1.2.3, not "latest"',
			"plugins/notes/tools/package.json: no workspaces",
			"plugins/notes/tools/package.json: no overrides",
			"plugins/notes/tools/package.json: no trustedDependencies",
		]);
	});

	test("no minified or vendored files", () => {
		const { r, base } = pullRequest((p) => {
			write(join(p, "dev.openagentd", "lib.min.js"), "x\n");
			write(join(p, "dev.openagentd", "vendor", "zip.js"), "x\n");
			write(join(p, "dev.openagentd", "packed.js"), `var a=${"1+".repeat(600)}1;\n`);
			write(join(p, "test", "plugin.test.ts"), "// two\n");
		});
		expect(firstPartyGate(r, base, false).problems).toEqual([
			"plugins/notes/dev.openagentd/lib.min.js: no minified code",
			"plugins/notes/dev.openagentd/packed.js: a line of 1208 characters looks minified; commit readable code",
			"plugins/notes/dev.openagentd/vendor/zip.js: no vendored code; declare the dependency in package.json instead",
		]);
	});

	test("long string literals are not minified code; dense files are", () => {
		expect(minified(`const tools = [{ description: "${"word ".repeat(600)}" }];\n`)).toBeNull();
		expect(minified(`${"var a=1,b=2,c=3,d=4,e=5,f=6,g=7,h=8,i=9;".repeat(8)}\n`.repeat(20))).toBe("lines of 306 characters on average look minified");
		expect(minified("const x = 1;\n".repeat(400))).toBeNull();
	});

	test("compiled files fail; other binary files are named for the reviewer", () => {
		const { r, base } = pullRequest((p) => {
			write(join(p, "dev.openagentd", "core.wasm"), new Uint8Array([0, 97, 115, 109]));
			write(join(p, "demo", "sheet.xlsx"), new Uint8Array([80, 75, 3, 4, 0, 0]));
		});
		const out = firstPartyGate(r, base, false);
		expect(out.problems).toEqual(["plugins/notes/dev.openagentd/core.wasm: no compiled code; commit its source"]);
		expect(out.warnings).toEqual(["plugins/notes/demo/sheet.xlsx: a binary file; review it by hand"]);
	});

	test("a code change needs an added or changed test file; docs alone do not", () => {
		const code = pullRequest((p) => write(join(p, "dev.openagentd", "plugin.ts"), "export default { tools: [] };\n"));
		expect(firstPartyGate(code.r, code.base, false).problems).toEqual([
			"plugins/notes: the code changes (plugins/notes/dev.openagentd/plugin.ts) need an added or changed test file (*.test.*)",
		]);
		const deleted = pullRequest((p) => {
			write(join(p, "dev.openagentd", "ui.tsx"), "export const x = 1;\n");
			rmSync(join(p, "test", "plugin.test.ts"));
			write(join(p, "test", "notes.txt"), "x\n");
		});
		expect(firstPartyGate(deleted.r, deleted.base, false).problems).toEqual([
			"plugins/notes: the code changes (plugins/notes/dev.openagentd/ui.tsx) need an added or changed test file (*.test.*)",
		]);
		const docs = pullRequest((p) => write(join(p, "README.md"), "Notes.\n"));
		expect(firstPartyGate(docs.r, docs.base, false).problems).toEqual([]);
	});

	test("any change to a plugin with a local MCP server needs the label", () => {
		// The pull request that adds the server needs it, and so does the next change to any file.
		const { r, base } = pullRequest((p) => write(join(p, "mcp.json"), { mcpServers: { notes: { command: "node", args: ["server.js"] } } }));
		expect(firstPartyGate(r, base, false).problems).toEqual([
			"plugins/notes: MCP servers widens: adds notes runs node server.js; a maintainer must add the capability-change label",
		]);
		const head = git(r, "rev-parse", "HEAD");
		write(join(r, "plugins", "notes", "README.md"), "Notes.\n");
		git(r, "add", "-A");
		git(r, "commit", "--quiet", "-m", "docs");
		expect(firstPartyGate(r, head, false).problems).toEqual([
			"plugins/notes: Local MCP servers widens: adds notes: runs a local MCP server and its files changed; a maintainer must add the capability-change label",
		]);
	});

	test("a removed plugin, and a pull request that changes none", () => {
		const removed = pullRequest((p) => rmSync(p, { recursive: true }));
		expect(firstPartyGate(removed.r, removed.base, false)).toEqual({ problems: [], warnings: [], notes: ["plugins/notes: removed"] });
		const none = pullRequest(() => {});
		expect(firstPartyGate(none.r, none.base, false).notes).toEqual(["No first-party plugin changes in this pull request."]);
	});
});
