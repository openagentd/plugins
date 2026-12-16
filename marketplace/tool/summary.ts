// The summary a pull request's CI run shows its reviewer: for each changed
// entry, what it points at, and for a plugin what its files at the pinned
// commit add and ask for (caps.ts), and for an update what changed since the
// previous pin: first what makes the app ask the user before it updates, then
// the hooks, host APIs and dependencies it installs without asking.
//
// CI runs this file from the base commit, never from the pull request, so a
// pull request cannot change what its own summary says.

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type Caps, diffCaps, labelOf, lists, readCaps } from "./caps.ts";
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

function code(folder: string): string {
	const file = CODE_FILES.find((f) => existsSync(join(folder, "dev.openagentd", f)));
	return file ? `\`dev.openagentd/${file}\` (it runs inside OpenAgentd)` : "none";
}

const items = (xs: string[]) => (xs.length ? xs.map((x) => `\`${clean(x)}\``).join(", ") : "none");

/** One line per thing the plugin adds or asks for. */
function capLines(c: Caps, minApp: unknown): string[] {
	const all = lists(c);
	const lines = [`- App versions: ${c.engines ? `\`${clean(c.engines)}\`` : "any"} (min_app ${minApp === undefined ? "not set" : clean(minApp)})`];
	for (const key of ["commands", "keybindings", "themes", "panels", "statusItems"]) lines.push(`- ${labelOf(key)}: ${items(all[key] ?? [])}`);
	lines.push(`- Settings: ${c.settings ? "yes" : "none"}`);
	for (const key of ["tools", "skills", "mcpServers", "permissions.net", "permissions.env"]) lines.push(`- ${labelOf(key)}: ${items(all[key] ?? [])}`);
	const other = Object.entries(c.permissions).filter(([k]) => k !== "net" && k !== "env");
	lines.push(`- Other permissions: ${other.length ? other.map(([k, v]) => `\`${clean(k)}\`: ${v.map(clean).join(", ")}`).join("; ") : "none"}`);
	for (const key of ["panelHosts", "hooks", "hostApis", "dependencies"]) lines.push(`- ${labelOf(key)}: ${items(all[key] ?? [])}`);
	return lines;
}

/** The change since the previous pin: what the app asks about, then what it does not ask about, then the rest. */
function diffLines(before: Caps, after: Caps, filesChanged: boolean): string[] {
	const changes = diffCaps(before, after, filesChanged);
	if (!changes.length) return ["- Nothing it adds or asks for changed."];
	const widened = changes.filter((c) => c.widens);
	const unasked = changes.filter((c) => c.unasked);
	const lines = widened.length
		? ["- **⚠ Asks for more since the previous pin; the app waits for the user's OK before updating:**", ...widened.map((c) => `  - ${c.label}: adds ${items(c.added)}`)]
		: ["- Asks for nothing new since the previous pin: installed copies update by themselves."];
	if (unasked.length) lines.push("- **Read these: the app installs them without asking:**", ...unasked.map((c) => `  - ${c.label}: adds ${items(c.added)}`));
	for (const c of changes) {
		const parts = [c.added.length && !c.widens && !c.unasked ? `adds ${items(c.added)}` : "", c.removed.length ? `removes ${items(c.removed)}` : ""].filter(Boolean);
		if (parts.length) lines.push(`- ${c.label}: ${parts.join("; ")}`);
	}
	return lines;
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
	const now = readCaps(folder);
	lines.push("", "#### What it adds at this pin", "", ...capLines(now, e.min_app), `- Code: ${code(folder)}`);
	if (c.status === "M" && typeof old === "string" && old !== e.rev && c.before) {
		lines.push("", "#### Changes since the previous pin", "");
		const oldPath = typeof c.before.path === "string" ? c.before.path : "";
		try {
			lines.push(...diffLines(readCaps(join(checkouts.get(String(c.before.source), old), oldPath)), now, c.before.sha256 !== e.sha256));
		} catch (err) {
			lines.push(`- ✗ cannot fetch the previous pin \`${clean(old)}\`: ${clean((err as Error).message)}`);
		}
	}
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
