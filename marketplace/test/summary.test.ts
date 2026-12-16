import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { githubRepo, summary } from "../tool/summary.ts";
import { treeHash } from "../tool/tree.ts";

const git = (cwd: string, ...args: string[]) =>
	execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd, encoding: "utf8" }).trim();
const json = (path: string, value: unknown) => {
	mkdirSync(join(path, ".."), { recursive: true });
	writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
};

/** A plugin's own repository: one commit, then a second that adds a server and a permission. */
function source() {
	const s = mkdtempSync(join(tmpdir(), "plugin-src-"));
	git(s, "init", "--quiet", "-b", "main");
	json(join(s, "plugin.json"), { name: "notes", version: "0.1.0" });
	mkdirSync(join(s, "skills", "take-notes"), { recursive: true });
	writeFileSync(join(s, "skills", "take-notes", "SKILL.md"), "---\nname: take-notes\n---\n");
	git(s, "add", ".");
	git(s, "commit", "--quiet", "-m", "one");
	const v1 = { rev: git(s, "rev-parse", "HEAD"), sha256: treeHash(s) };
	json(join(s, "plugin.json"), {
		name: "notes",
		version: "0.2.0",
		extensions: { "dev.openagentd": { api: 2, permissions: { net: ["api.notes.example"], env: ["NOTES_TOKEN"], workspace: "write" } } },
	});
	json(join(s, "mcp.json"), { mcpServers: { notes: { command: "npx", args: ["-y", "notes-mcp@1.2.3"] }, remote: { type: "http", url: "https://mcp.notes.example/mcp" } } });
	mkdirSync(join(s, "dev.openagentd"));
	writeFileSync(join(s, "dev.openagentd", "plugin.ts"), 'import { log } from "openagentd";\nexport default { hooks: { "tool.after"() { log.info("x"); } } };\n');
	git(s, "add", ".");
	git(s, "commit", "--quiet", "-m", "two");
	const v2 = { rev: git(s, "rev-parse", "HEAD"), sha256: treeHash(s) };
	// Three adds a command and its shortcut and drops the local server, and asks for nothing new
	// (with the local server kept, any change to its files would ask).
	const dev = {
		api: 2,
		engines: { openagentd: ">=4.1.0" },
		permissions: { net: ["api.notes.example"], env: ["NOTES_TOKEN"], workspace: "write" },
		contributes: { commands: [{ id: "draft", title: "Draft", run: "draft" }], keybindings: [{ command: "draft", key: "Mod+Alt+D" }] },
	};
	json(join(s, "plugin.json"), { name: "notes", version: "0.3.0", extensions: { "dev.openagentd": dev } });
	json(join(s, "mcp.json"), { mcpServers: { remote: { type: "http", url: "https://mcp.notes.example/mcp" } } });
	git(s, "commit", "--quiet", "-am", "three");
	return { url: `file://${s}`, v1, v2, v3: { rev: git(s, "rev-parse", "HEAD"), sha256: treeHash(s) } };
}

const entry = (url: string, pins: { rev: string; sha256: string }, minApp = "4.0.0") => ({ id: "notes", name: "Notes", description: "Takes notes.", source: url, ...pins, min_app: minApp });

/** This repository in miniature: a base commit, then the pull request's commit on top. */
function pullRequest(change: (r: string) => void, before: (r: string) => void = () => {}) {
	const r = mkdtempSync(join(tmpdir(), "pr-"));
	git(r, "init", "--quiet", "-b", "main");
	writeFileSync(join(r, "README.md"), "x\n");
	before(r);
	git(r, "add", ".");
	git(r, "commit", "--quiet", "-m", "base");
	const base = git(r, "rev-parse", "HEAD");
	change(r);
	git(r, "add", "-A");
	git(r, "commit", "--quiet", "-m", "pr");
	return { r, base };
}

describe("the pull request summary", () => {
	const src = source();

	test("a new plugin: what it adds at its pinned commit, and that the pins match", () => {
		const { r, base } = pullRequest((r) => json(join(r, "marketplace/plugins/notes.json"), entry(src.url, src.v2)));
		const md = summary(r, base, "someone");
		expect(md).toContain("### New plugin `notes` (Notes)");
		expect(md).toContain(`- Pinned at \`${src.v2.rev}\`: the name and the fingerprint match.`);
		expect(md).toContain(
			[
				"#### What it adds at this pin",
				"",
				"- App versions: any (min_app 4.0.0)",
				"- Commands: none",
				"- Keybindings: none",
				"- Themes: none",
				"- Panels: none",
				"- Status items: none",
				"- Settings: none",
				"- Tools: none",
				"- Skills: `take-notes`",
				"- MCP servers: `notes runs npx -y notes-mcp@1.2.3`, `remote at https://mcp.notes.example/mcp`",
				"- Network hosts: `api.notes.example`",
				"- Environment variables: `NOTES_TOKEN`",
				"- Other permissions: `workspace`: read, write",
				"- Page origins: none",
				"- Hooks: `tool.after`",
				"- Host APIs: `log`",
				"- Dependencies: none",
				"- Code: `dev.openagentd/plugin.ts` (it runs inside OpenAgentd)",
			].join("\n"),
		);
		expect(md).not.toContain("Changes since the previous pin");
	});

	test("an update names both commits, and calls out what widens since the previous pin", () => {
		const file = (r: string) => join(r, "marketplace/plugins/notes.json");
		const { r, base } = pullRequest(
			(r) => json(file(r), entry(src.url, src.v2)),
			(r) => json(file(r), entry(src.url, src.v1)),
		);
		const md = summary(r, base, "someone");
		expect(md).toContain("### Updated plugin `notes` (Notes)");
		expect(md).toContain(`- From \`${src.v1.rev}\` to \`${src.v2.rev}\``);
		expect(md).toContain(
			[
				"#### Changes since the previous pin",
				"",
				"- **⚠ Asks for more since the previous pin; the app waits for the user's OK before updating:**",
				"  - MCP servers: adds `notes runs npx -y notes-mcp@1.2.3`, `remote at https://mcp.notes.example/mcp`",
				"  - Environment variables: adds `NOTES_TOKEN`",
				"  - Network hosts: adds `api.notes.example`",
				"  - Permission `workspace`: adds `read`, `write`",
				"  - Code: adds `running its own code`",
				"- **Read these: the app installs them without asking:**",
				"  - Hooks: adds `tool.after`",
				"  - Host APIs: adds `log`",
			].join("\n"),
		);
	});

	test("an update that asks for nothing new says so, and lists what it adds", () => {
		const file = (r: string) => join(r, "marketplace/plugins/notes.json");
		const { r, base } = pullRequest(
			(r) => json(file(r), entry(src.url, src.v3, "4.1.0")),
			(r) => json(file(r), entry(src.url, src.v2)),
		);
		const md = summary(r, base, "someone");
		expect(md).toContain("- Asks for nothing new since the previous pin: installed copies update by themselves.\n- Commands: adds `draft`\n- Keybindings: adds `Mod+Alt+D → draft`");
		expect(md).toContain("- App versions: `>=4.1.0` (min_app 4.1.0)");
		expect(md).toContain("- App versions: adds `>=4.1.0`");
	});

	test("pins that do not match are said first", () => {
		const { r, base } = pullRequest((r) => json(join(r, "marketplace/plugins/notes.json"), entry(src.url, { ...src.v2, sha256: "0".repeat(64) })));
		expect(summary(r, base, "someone")).toContain(`- ✗ sha256 does not match the folder at ${src.v2.rev}: it is ${src.v2.sha256}`);
	});

	test("a connector: its address and how it signs in, and the old address on a change", () => {
		const c = (url: string) => ({ id: "notes", name: "Notes", description: "d", url, auth: "oauth" });
		const file = (r: string) => join(r, "marketplace/connectors/notes.json");
		const added = pullRequest((r) => json(file(r), c("https://mcp.notes.example/mcp")));
		expect(summary(added.r, added.base, "someone")).toContain("### New connector `notes` (Notes)\n\n- Address: https://mcp.notes.example/mcp (host mcp.notes.example), signs in: oauth");
		const moved = pullRequest((r) => json(file(r), c("https://elsewhere.example/mcp")), (r) => json(file(r), c("https://mcp.notes.example/mcp")));
		expect(summary(moved.r, moved.base, "someone")).toContain("- The address changes from https://mcp.notes.example/mcp");
	});

	test("a removed entry, and a pull request with no entry changes", () => {
		const file = (r: string) => join(r, "marketplace/plugins/notes.json");
		const removed = pullRequest((r) => execFileSync("rm", [file(r)]), (r) => json(file(r), entry(src.url, src.v1)));
		expect(summary(removed.r, removed.base, "someone")).toContain("### Removed plugin `notes`");
		const none = pullRequest((r) => writeFileSync(join(r, "README.md"), "y\n"));
		expect(summary(none.r, none.base, "someone")).toBe("No marketplace entry changes in this pull request.\n");
	});

	test("says whether the pull request comes from the owner of the plugin's source", () => {
		expect(githubRepo("https://github.com/Ada/notes.git")).toEqual({ owner: "Ada", repo: "notes" });
		expect(githubRepo("https://gitlab.com/ada/notes.git")).toBeNull();
		const md = (author: string) => {
			const { r, base } = pullRequest((r) => json(join(r, "marketplace/plugins/notes.json"), entry("https://github.com/Ada/notes.git", src.v2)));
			return summary(r, base, author, { fetch: false });
		};
		expect(md("ada")).toContain("- Sent by @ada, the owner of github.com/Ada/notes.");
		expect(md("mallory")).toContain("- Sent by @mallory, not the owner of github.com/Ada/notes: read the change closely.");
		expect(md("mallory")).toContain(`- Code at the pinned commit: https://github.com/Ada/notes/tree/${src.v2.rev}`);
		const ours = pullRequest((r) => json(join(r, "marketplace/plugins/notes.json"), entry("https://github.com/openagentd/plugins.git", src.v2)));
		expect(summary(ours.r, ours.base, "lthoangg", { fetch: false })).toContain("- A first-party plugin, in github.com/openagentd/plugins.");
	});
});
