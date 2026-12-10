// The summary a pull request's CI run shows its reviewer: for each changed
// entry, what it points at, and for a plugin what its files at the pinned
// commit ask for, the way the app's install summary reads them (plugin.json
// permissions, mcp.json servers, skills/, the code entry file).
//
// CI runs this file from the base commit, never from the pull request, so a
// pull request cannot change what its own summary says.

import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { Checkouts, pinProblems } from "./fetch.ts";
import { type Obj, isObj } from "./rules.ts";

type Kind = "plugins" | "connectors";
type Change = { kind: Kind; id: string; status: "A" | "M" | "D"; before?: Obj; after?: Obj };

const CODE_FILES = ["plugin.ts", "plugin.js", "plugin.luau"];

const git = (repo: string, ...args: string[]) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });

/** Text from an entry or a plugin's files, safe inside a Markdown line and a code span. */
const clean = (v: unknown) => String(v).replace(/[`\r\n]+/g, " ").slice(0, 300);

/** `{owner, repo}` of a GitHub https URL, or null. */
export function githubRepo(url: unknown): { owner: string; repo: string } | null {
	const m = typeof url === "string" ? /^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(url) : null;
	return m ? { owner: m[1] as string, repo: m[2] as string } : null;
}

/** The entries the pull request adds, changes or removes, against the commit it is based on. */
function changes(repo: string, base: string): Change[] {
	const out: Change[] = [];
	const lines = git(repo, "diff", "--name-status", "--no-renames", `${base}...HEAD`, "--", "marketplace/plugins", "marketplace/connectors");
	for (const line of lines.split("\n").filter(Boolean)) {
		const [status, file] = line.split("\t") as [string, string];
		const m = /^marketplace\/(plugins|connectors)\/([^/]+)\.json$/.exec(file);
		if (!m || !["A", "M", "D"].includes(status)) continue;
		const read = (rev: string): Obj | undefined => {
			try {
				const v: unknown = JSON.parse(git(repo, "show", `${rev}:${file}`));
				return isObj(v) ? v : undefined;
			} catch {
				return undefined;
			}
		};
		out.push({ kind: m[1] as Kind, id: m[2] as string, status: status as Change["status"], before: status === "A" ? undefined : read(base), after: status === "D" ? undefined : read("HEAD") });
	}
	return out;
}

function permissions(manifest: Obj): string {
	const ns = isObj(manifest.extensions) ? manifest.extensions["dev.openagentd"] : undefined;
	const perms = isObj(ns) && isObj(ns.permissions) ? ns.permissions : {};
	const parts = Object.keys(perms)
		.sort()
		.map((k) => {
			const v = perms[k];
			const shown = Array.isArray(v) ? v.map(clean).join(", ") : typeof v === "boolean" ? (v ? "yes" : "no") : typeof v === "string" ? clean(v) : clean(JSON.stringify(v));
			return `\`${clean(k)}\`: ${shown}`;
		});
	return parts.length ? parts.join("; ") : "none";
}

function servers(folder: string): string {
	let doc: unknown;
	try {
		doc = JSON.parse(readFileSync(join(folder, "mcp.json"), "utf8"));
	} catch {
		return existsSync(join(folder, "mcp.json")) ? "mcp.json is not readable JSON" : "none";
	}
	const all = isObj(doc) && isObj(doc.mcpServers) ? doc.mcpServers : {};
	const parts = Object.entries(all).map(([name, s]) => {
		if (!isObj(s)) return `\`${clean(name)}\` (malformed)`;
		if (typeof s.url === "string") return `\`${clean(name)}\` at ${clean(s.url)}`;
		const args = Array.isArray(s.args) ? s.args.map(clean) : [];
		return `\`${clean(name)}\` runs \`${[clean(s.command), ...args].join(" ")}\``;
	});
	return parts.length ? parts.join("; ") : "none";
}

function skills(folder: string): string {
	const dir = join(folder, "skills");
	const names = existsSync(dir) ? readdirSync(dir).filter((n) => !n.startsWith(".") && statSync(join(dir, n)).isDirectory()) : [];
	return names.length ? names.sort().map(clean).join(", ") : "none";
}

function code(folder: string): string {
	const file = CODE_FILES.find((f) => existsSync(join(folder, "dev.openagentd", f)));
	return file ? `\`dev.openagentd/${file}\` (it runs inside OpenAgentd)` : "none";
}

function pluginSection(c: Change, author: string, checkouts: Checkouts | null): string[] {
	const e = (c.after ?? c.before ?? {}) as Obj;
	if (c.status === "D") return [`### Removed plugin \`${clean(c.id)}\``];
	const lines = [`### ${c.status === "A" ? "New" : "Updated"} plugin \`${clean(c.id)}\` (${clean(e.name)})`, ""];
	const gh = githubRepo(e.source);
	const path = typeof e.path === "string" ? e.path : "";
	const old = c.before?.rev;
	if (c.status === "M" && old !== e.rev) {
		lines.push(`- From \`${clean(old)}\` to \`${clean(e.rev)}\``);
		if (gh) lines.push(`- Changes: https://github.com/${gh.owner}/${gh.repo}/compare/${clean(old)}...${clean(e.rev)}`);
	}
	if (gh) {
		const owns = author.toLowerCase() === gh.owner.toLowerCase();
		if (gh.owner.toLowerCase() === "openagentd") lines.push(`- A first-party plugin, in github.com/${gh.owner}/${gh.repo}.`);
		else if (owns) lines.push(`- Sent by @${clean(author)}, the owner of github.com/${gh.owner}/${gh.repo}.`);
		else lines.push(`- Sent by @${clean(author)}, not the owner of github.com/${gh.owner}/${gh.repo}: read the change closely.`);
		lines.push(`- Code at the pinned commit: https://github.com/${gh.owner}/${gh.repo}/tree/${clean(e.rev)}${path ? `/${clean(path)}` : ""}`);
	} else {
		lines.push(`- Source: ${clean(e.source)} (not on GitHub: check who owns it)`);
	}
	if (!checkouts) return lines;
	const problems = pinProblems(e, checkouts);
	if (problems.length) return [...lines, ...problems.map((p) => `- ✗ ${clean(p)}`)];
	lines.push(`- Pinned at \`${clean(e.rev)}\`: the name and the fingerprint match.`);
	const folder = join(checkouts.get(String(e.source), String(e.rev)), path);
	let manifest: Obj = {};
	try {
		const m: unknown = JSON.parse(readFileSync(join(folder, "plugin.json"), "utf8"));
		if (isObj(m)) manifest = m;
	} catch {}
	lines.push(`- Permissions: ${permissions(manifest)}`, `- MCP servers: ${servers(folder)}`, `- Skills: ${skills(folder)}`, `- Code: ${code(folder)}`);
	return lines;
}

function connectorSection(c: Change): string[] {
	if (c.status === "D") return [`### Removed connector \`${clean(c.id)}\``];
	const e = c.after ?? {};
	let host = "?";
	try {
		host = new URL(String(e.url)).host;
	} catch {}
	const auth = isObj(e.auth) ? `a key in ${clean(e.auth.header)}` : clean(e.auth);
	const lines = [`### ${c.status === "A" ? "New" : "Updated"} connector \`${clean(c.id)}\` (${clean(e.name)})`, "", `- Address: ${clean(e.url)} (host ${clean(host)}), signs in: ${auth}`];
	if (c.status === "M" && c.before?.url !== e.url) lines.push(`- The address changes from ${clean(c.before?.url)}`);
	return lines;
}

/** The Markdown summary of the pull request at HEAD of `repo`, based on `base`, sent by `author`. */
export function summary(repo: string, base: string, author: string, opts: { fetch?: boolean } = {}): string {
	const all = changes(repo, base);
	if (!all.length) return "No marketplace entry changes in this pull request.\n";
	const checkouts = opts.fetch === false ? null : new Checkouts();
	const sections = all.map((c) => (c.kind === "plugins" ? pluginSection(c, author, checkouts) : connectorSection(c)).join("\n"));
	return `## Marketplace entries in this pull request\n\n${sections.join("\n\n")}\n`;
}
