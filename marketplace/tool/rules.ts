// The rules every marketplace entry must pass. They are the app's own
// (appv3/crates/api/src/gallery.rs and src/marketplace/plugins.rs in the
// openagentd repository), made stricter where the app would quietly drop or
// default a field: here, anything the app would not show as written fails.

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Fields in the order the built lists write them; any other field fails. */
export const CONNECTOR_FIELDS = [
	"id", "name", "category", "description", "example", "url", "auth", "previous_urls", "min_app", "icon",
] as const;
export const PLUGIN_FIELDS = [
	"id", "name", "description", "category", "author", "homepage", "source", "path", "rev", "sha256", "min_app",
] as const;
const AUTH_FIELDS = ["header", "template", "key_url", "key_label"];

const ID = /^[a-z][a-z0-9-]{0,39}$/;
const HEADER = /^[A-Za-z0-9-]{1,64}$/;
// The app's icon rule: one SVG path, commands and numbers only.
const ICON_PATH = /^[MmLlHhVvCcSsQqTtAaZz0-9 .,eE+-]{1,4096}$/;
const VIEW_BOX = /^-?[0-9.]+ -?[0-9.]+ [0-9.]+ [0-9.]+$/;
const VERSION = /^\d+\.\d+\.\d+$/;
// Every listed plugin's code lives in this repository, under plugins/.
export const PLUGIN_SOURCE = "https://github.com/openagentd/plugins.git";
export const PLUGIN_ROOT = "plugins/";
// Characters a shell takes literally: all a plugin's source or path may hold.
const LITERAL = /^[A-Za-z0-9._~:/@%+-]+$/;
// A plugin's name goes into the chat message Add drafts, so it is plain words only.
const PLAIN_NAME = /^[\p{L}\p{N}](?:[\p{L}\p{N} .'&+-]*[\p{L}\p{N}.'&+-])?$/u;

const chars = (s: string) => [...s].length;

/** An address the app accepts: https, a host, and no user information. */
export function isHttps(v: unknown): boolean {
	if (typeof v !== "string") return false;
	try {
		const u = new URL(v);
		return u.protocol === "https:" && u.hostname !== "" && u.username === "" && u.password === "";
	} catch {
		return false;
	}
}

/** Text of 1 to `max` characters, without spaces around it. */
function text(v: unknown, max: number): boolean {
	return typeof v === "string" && v.trim() !== "" && v.trim() === v && chars(v) <= max;
}

/** Plain words: letters, digits, spaces and - . ' & +, at most 60 characters. */
export function plainName(v: unknown): boolean {
	return typeof v === "string" && chars(v) <= 60 && PLAIN_NAME.test(v);
}

function unknownFields(e: Obj, known: readonly string[], where = ""): string[] {
	return Object.keys(e)
		.filter((k) => !known.includes(k))
		.map((k) => `${where}${k} is not a known field`);
}

/** Problems with one connector entry, one line each; empty when it is valid. */
export function connectorProblems(e: unknown): string[] {
	if (!isObj(e)) return ["not an object"];
	const p = unknownFields(e, CONNECTOR_FIELDS);
	if (typeof e.id !== "string" || !ID.test(e.id)) p.push("id must be lowercase letters, digits and -, from a letter, at most 40");
	if (!text(e.name, 60)) p.push("name is required, at most 60 characters");
	if (!text(e.description, 300)) p.push("description is required, at most 300 characters");
	if ("example" in e && !text(e.example, 160)) p.push("example must be text, at most 160 characters");
	if ("category" in e && !text(e.category, 30)) p.push("category must be text, at most 30 characters");
	if (!isHttps(e.url)) p.push("url must be https, with no user information");
	if ("previous_urls" in e && !(Array.isArray(e.previous_urls) && e.previous_urls.every(isHttps))) {
		p.push("previous_urls must be a list of https addresses");
	}
	if ("min_app" in e && !(typeof e.min_app === "string" && VERSION.test(e.min_app))) p.push("min_app must be a version like 4.0.0");
	const auth = e.auth;
	if (isObj(auth)) {
		p.push(...unknownFields(auth, AUTH_FIELDS, "auth."));
		if (typeof auth.header !== "string" || !HEADER.test(auth.header)) p.push("auth.header must be a header name");
		if (typeof auth.template !== "string" || !auth.template.includes("{key}") || auth.template.length > 200) {
			p.push("auth.template must contain {key}, at most 200 characters");
		}
		if ("key_url" in auth && !isHttps(auth.key_url)) p.push("auth.key_url must be https");
		if ("key_label" in auth && !text(auth.key_label, 60)) p.push("auth.key_label must be text, at most 60 characters");
	} else if (auth !== "none" && auth !== "oauth") {
		p.push("auth must be none, oauth or a key object");
	}
	if ("icon" in e) {
		const icon = e.icon;
		if (!isObj(icon)) p.push('icon must be {"path": ..., "view_box": ...}');
		else {
			p.push(...unknownFields(icon, ["path", "view_box"], "icon."));
			if (typeof icon.path !== "string" || !ICON_PATH.test(icon.path)) p.push("icon.path must be SVG path data, at most 4096 characters");
			if (typeof icon.view_box !== "string" || !VIEW_BOX.test(icon.view_box)) p.push("icon.view_box must be four numbers");
		}
	}
	return p;
}

const hex = (v: unknown, lens: number[]) => typeof v === "string" && lens.includes(v.length) && /^[0-9a-f]+$/.test(v);

/** Problems with one plugin entry, one line each; empty when it is valid. */
export function pluginProblems(e: unknown): string[] {
	if (!isObj(e)) return ["not an object"];
	const p = unknownFields(e, PLUGIN_FIELDS);
	if (typeof e.id !== "string" || !ID.test(e.id)) p.push("id must be lowercase letters, digits and -, from a letter, at most 40");
	if (!plainName(e.name)) p.push("name is required: plain words (letters, digits, spaces and - . ' & +), at most 60 characters");
	if (!text(e.description, 300)) p.push("description is required, at most 300 characters");
	if ("category" in e && !text(e.category, 30)) p.push("category must be text, at most 30 characters");
	if ("author" in e && !text(e.author, 60)) p.push("author must be text, at most 60 characters");
	// The app shows "By OpenAgentd" for this author: only our own repositories
	// may claim it, however it is spelled.
	const claimsUs = typeof e.author === "string" && e.author.toLowerCase().replace(/[^a-z0-9]/g, "").includes("openagentd");
	if (claimsUs && !(typeof e.source === "string" && e.source.startsWith("https://github.com/openagentd/"))) {
		p.push("author may name OpenAgentd only for a source under https://github.com/openagentd/");
	}
	if ("homepage" in e && !isHttps(e.homepage)) p.push("homepage must be https, with no user information");
	// The homepage is where people read the plugin, so it must show the code the
	// app installs: the source repository or a page inside it.
	else if ("homepage" in e && typeof e.source === "string" && !insideRepo(e.homepage as string, e.source)) {
		p.push("homepage must be the source repository or a page inside it");
	}
	const src = e.source;
	if (src !== PLUGIN_SOURCE) {
		p.push(`source must be ${PLUGIN_SOURCE}: a listed plugin's code lives in this repository`);
	}
	const path = e.path;
	const pathOk =
		typeof path === "string" &&
		path.startsWith(PLUGIN_ROOT) &&
		path.length <= 200 &&
		LITERAL.test(path) &&
		!path.startsWith("/") &&
		path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
	if (!pathOk) p.push(`path must be a folder under ${PLUGIN_ROOT} (for example plugins/my-plugin), relative, at most 200`);
	if (!hex(e.rev, [40, 64])) p.push("rev must be a full commit id: 40 or 64 lowercase hex");
	if (!hex(e.sha256, [64])) p.push("sha256 must be the plugin's fingerprint: 64 lowercase hex");
	if ("min_app" in e && !(typeof e.min_app === "string" && VERSION.test(e.min_app))) p.push("min_app must be a version like 4.0.0");
	return p;
}

/** Whether `page` is the repository `source` (a git URL) or a page under it. */
function insideRepo(page: string, source: string): boolean {
	try {
		const repo = new URL(source.replace(/\.git$/, "")).href.replace(/\/+$/, "").toLowerCase();
		const href = new URL(page).href.toLowerCase();
		return href === repo || href.startsWith(`${repo}/`);
	} catch {
		return false;
	}
}
