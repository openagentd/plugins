// What a plugin folder adds and asks for, read from its files without running
// any of its code: plugin.json (permissions, contributes, engines), mcp.json,
// skills/, package.json, and the code under dev.openagentd/ for tool names,
// hooks and the host APIs it imports. Tools, hooks and host APIs are found by
// pattern, so they are a reviewer's guide, not proof.
//
// The pull request summary, the first-party gate and the built list's `adds`
// all read plugins through `readCaps`.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { type Obj, isObj } from "./rules.ts";

export type Caps = {
	engines: string | null;
	commands: string[];
	keybindings: string[];
	themes: string[];
	panels: string[];
	statusItems: string[];
	settings: boolean;
	tools: string[];
	skills: string[];
	mcpServers: string[];
	/** Each permission's grants, as a list: `net: true` is `["*"]`, `workspace: "write"` is `["read", "write"]`. */
	permissions: Record<string, string[]>;
	/** Origins a panel's page may reach (`csp.connectDomains` and `csp.resourceDomains`). */
	panelHosts: string[];
	hooks: string[];
	hostApis: string[];
	/** `name@version` from package.json, every kind of dependency. */
	dependencies: string[];
};

export const NO_CAPS: Caps = {
	engines: null, commands: [], keybindings: [], themes: [], panels: [], statusItems: [], settings: false,
	tools: [], skills: [], mcpServers: [], permissions: {}, panelHosts: [], hooks: [], hostApis: [], dependencies: [],
};

const HOOKS = /["'](tool\.before|tool\.after|turn\.context|turn\.stopping)["']/g;
const TOOL_NAME = /\bname\s*[:=]\s*["']([a-z][a-z0-9_]{0,63})["']\s*,\s*description\s*[:=]/g;
const CODE = /\.(ts|js|mjs|luau)$/;

const str = (v: unknown) => String(v).replace(/[\r\n]+/g, " ").slice(0, 200);
const uniqSorted = (xs: string[]) => [...new Set(xs)].sort();
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.filter(isObj) : []);

function json(path: string): unknown {
	try {
		return JSON.parse(readFileSync(path, "utf8"));
	} catch {
		return undefined;
	}
}

function grants(name: string, v: unknown): string[] {
	if (v === true) return [name === "net" ? "*" : "yes"];
	if (v === false || v === null || v === undefined) return [];
	if (name === "workspace" && v === "write") return ["read", "write"];
	if (Array.isArray(v)) return uniqSorted(v.map(str));
	return [typeof v === "string" ? str(v) : str(JSON.stringify(v))];
}

function codeFiles(dir: string): string[] {
	if (!existsSync(dir)) return [];
	const out: string[] = [];
	for (const n of readdirSync(dir).sort()) {
		const p = join(dir, n);
		if (n.startsWith(".") || n === "node_modules") continue;
		if (statSync(p).isDirectory()) out.push(...codeFiles(p));
		else if (CODE.test(n) && !n.endsWith(".d.ts")) out.push(p);
	}
	return out;
}

/** Host API names one code file uses: what it imports from "openagentd", or reads off the Luau module. */
export function hostApisIn(source: string): string[] {
	const out: string[] = [];
	for (const m of source.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s*from\s*["']openagentd["']/g)) {
		if (m[1]) continue;
		for (const part of (m[2] as string).split(",")) {
			const name = part.trim().split(/\s+as\s+/)[0]?.trim() ?? "";
			if (name && !name.startsWith("type ")) out.push(name);
		}
	}
	const modules = [
		...[...source.matchAll(/import\s+\*\s+as\s+(\w+)\s+from\s*["']openagentd["']/g)].map((m) => m[1] as string),
		...[...source.matchAll(/local\s+(\w+)\s*=\s*require\(\s*["']@openagentd["']\s*\)/g)].map((m) => m[1] as string),
	];
	for (const mod of modules) {
		for (const m of source.matchAll(new RegExp(`\\b${mod}\\.([a-z]\\w*)`, "g"))) out.push(m[1] as string);
	}
	return uniqSorted(out);
}

function mcpServers(folder: string): string[] {
	const doc = json(join(folder, "mcp.json"));
	if (doc === undefined) return existsSync(join(folder, "mcp.json")) ? ["mcp.json is not readable JSON"] : [];
	const all = isObj(doc) && isObj(doc.mcpServers) ? doc.mcpServers : {};
	return Object.entries(all)
		.map(([name, s]) => {
			if (!isObj(s)) return `${str(name)} (malformed)`;
			if (typeof s.url === "string") return `${str(name)} at ${str(s.url)}`;
			const args = Array.isArray(s.args) ? s.args.map(str) : [];
			return `${str(name)} runs ${[str(s.command), ...args].join(" ")}`;
		})
		.sort();
}

function dependencies(folder: string): string[] {
	const pkg = json(join(folder, "package.json"));
	if (!isObj(pkg)) return [];
	const out: string[] = [];
	for (const kind of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
		const deps = pkg[kind];
		if (isObj(deps)) for (const [n, v] of Object.entries(deps)) out.push(`${str(n)}@${str(v)}`);
	}
	return uniqSorted(out);
}

/** What the plugin in `folder` adds and asks for. */
export function readCaps(folder: string): Caps {
	const manifest = json(join(folder, "plugin.json"));
	const ns = isObj(manifest) && isObj(manifest.extensions) ? manifest.extensions["dev.openagentd"] : undefined;
	const dev = isObj(ns) ? ns : {};
	const c = isObj(dev.contributes) ? dev.contributes : {};
	const perms = isObj(dev.permissions) ? dev.permissions : {};
	const ids = (v: unknown) => list(v).map((x) => str(x.id));
	const permissions: Record<string, string[]> = {};
	for (const k of Object.keys(perms).sort()) {
		const g = grants(k, perms[k]);
		if (g.length) permissions[str(k)] = g;
	}
	const panelHosts = list(c.panels).flatMap((p) => {
		const csp = isObj(p.csp) ? p.csp : {};
		return [csp.connectDomains, csp.resourceDomains].flatMap((d) => (Array.isArray(d) ? d.map(str) : []));
	});
	const skillsDir = join(folder, "skills");
	const skills = existsSync(skillsDir) ? readdirSync(skillsDir).filter((n) => !n.startsWith(".") && statSync(join(skillsDir, n)).isDirectory()) : [];
	const sources = codeFiles(join(folder, "dev.openagentd")).map((f) => readFileSync(f, "utf8"));
	const engines = isObj(dev.engines) && typeof dev.engines.openagentd === "string" ? str(dev.engines.openagentd) : null;
	return {
		engines,
		commands: ids(c.commands),
		keybindings: list(c.keybindings).map((k) => `${str(k.key)} → ${str(k.command)}`),
		themes: ids(c.themes),
		panels: ids(c.panels),
		statusItems: ids(c.statusItems),
		settings: isObj(c.settings),
		tools: uniqSorted(sources.flatMap((s) => [...s.matchAll(TOOL_NAME)].map((m) => m[1] as string))),
		skills: uniqSorted(skills.map(str)),
		mcpServers: mcpServers(folder),
		permissions,
		panelHosts: uniqSorted(panelHosts),
		hooks: uniqSorted(sources.flatMap((s) => [...s.matchAll(HOOKS)].map((m) => m[1] as string))),
		hostApis: uniqSorted(sources.flatMap(hostApisIn)),
		dependencies: dependencies(folder),
	};
}

/** The small "what it adds" object the built plugins list carries for each entry. */
export function adds(c: Caps): Obj {
	return {
		commands: c.commands.length,
		panels: c.panels.length,
		statusItems: c.statusItems.length,
		keybindings: c.keybindings.length,
		themes: c.themes.length,
		tools: c.tools.length,
		skills: c.skills.length,
		mcpServers: c.mcpServers.length,
		settings: c.settings,
		permissions: Object.keys(c.permissions),
	};
}

export type CapChange = { key: string; label: string; added: string[]; removed: string[]; widens: boolean };

/** Labels of the list-valued capabilities, in the order a summary shows them. */
export const LABELS: Record<string, string> = {
	commands: "Commands",
	keybindings: "Keybindings",
	themes: "Themes",
	panels: "Panels",
	statusItems: "Status items",
	tools: "Tools",
	skills: "Skills",
	mcpServers: "MCP servers",
	"permissions.net": "Network hosts",
	"permissions.env": "Environment variables",
	panelHosts: "Panel hosts",
	hooks: "Hooks",
	hostApis: "Host APIs",
	dependencies: "Dependencies",
};

/** Keys whose additions give the plugin more reach: anything else only adds features. */
export const WIDENING = (key: string) => key.startsWith("permissions.") || ["mcpServers", "panelHosts", "hooks", "hostApis", "dependencies"].includes(key);

/** A dependency is the same one at another version. */
const identity = (key: string, v: string) => (key === "dependencies" ? v.slice(0, v.lastIndexOf("@") > 0 ? v.lastIndexOf("@") : v.length) : v);

/** Every list-valued capability by key, permissions as `permissions.<name>`. */
export function lists(c: Caps): Record<string, string[]> {
	const out: Record<string, string[]> = {};
	for (const k of Object.keys(LABELS)) if (!k.startsWith("permissions.")) out[k] = c[k as keyof Caps] as string[];
	for (const [k, v] of Object.entries(c.permissions)) out[`permissions.${k}`] = v;
	return out;
}

export const labelOf = (key: string) => LABELS[key] ?? `Permission \`${key.replace(/^permissions\./, "")}\``;

/** What changed from `before` to `after`. An addition to a widening key widens; a new version of a dependency does not. */
export function diffCaps(before: Caps, after: Caps): CapChange[] {
	const a = lists(before);
	const b = lists(after);
	const out: CapChange[] = [];
	for (const key of [...new Set([...Object.keys(a), ...Object.keys(b)])]) {
		const was = a[key] ?? [];
		const now = b[key] ?? [];
		const added = now.filter((x) => !was.includes(x));
		const removed = was.filter((x) => !now.includes(x));
		if (!added.length && !removed.length) continue;
		const known = new Set(was.map((x) => identity(key, x)));
		const widens = WIDENING(key) && added.some((x) => !known.has(identity(key, x)));
		out.push({ key, label: labelOf(key), added, removed, widens });
	}
	if (before.settings !== after.settings) out.push({ key: "settings", label: "Settings", added: after.settings ? ["a settings page"] : [], removed: before.settings ? ["a settings page"] : [], widens: false });
	if (before.engines !== after.engines) {
		out.push({ key: "engines", label: "App versions", added: after.engines ? [after.engines] : [], removed: before.engines ? [before.engines] : [], widens: false });
	}
	return out;
}
