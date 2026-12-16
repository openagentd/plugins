// Reads marketplace/connectors/*.json and marketplace/plugins/*.json, one
// entry per file named after its id, and builds the two lists the site
// serves: dist/connectors.json and dist/plugins.json (contract v1).
//
// The app shows a list in its own order, so marketplace/order.json sets it:
// the ids it names come first, in its order; any other entry follows, by id.

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CONNECTOR_FIELDS, type Obj, PLUGIN_FIELDS, connectorProblems, isObj, pluginProblems } from "./rules.ts";

/** The most a list may weigh; the app refuses a bigger one. */
export const MAX_LIST_BYTES = 512 * 1024;

export const KINDS = {
	connectors: { fields: CONNECTOR_FIELDS as readonly string[], problems: connectorProblems },
	// `adds` is never written in an entry file: `withAdds` reads it from the plugin at its pin.
	plugins: { fields: [...PLUGIN_FIELDS, "adds"] as readonly string[], problems: pluginProblems },
} as const;
export type Kind = keyof typeof KINDS;

const ORDER_FILE = "order.json";

export type Built = {
	/** File name under dist/ → its exact contents. */
	dist: Record<string, string>;
	entries: Record<Kind, Obj[]>;
	problems: string[];
};

/** The entries of one kind, sorted by id, and what is wrong with them. */
export function loadKind(root: string, kind: Kind): { entries: Obj[]; ids: Set<string>; problems: string[] } {
	const dir = join(root, kind);
	const problems: string[] = [];
	const entries: Obj[] = [];
	const seen = new Map<string, string>();
	const files = existsSync(dir) ? readdirSync(dir).sort() : [];
	for (const file of files) {
		const where = `${kind}/${file}`;
		if (file.startsWith(".")) continue;
		if (!file.endsWith(".json")) {
			problems.push(`${where}: only <id>.json files belong here`);
			continue;
		}
		let value: unknown;
		try {
			value = JSON.parse(readFileSync(join(dir, file), "utf8"));
		} catch (e) {
			problems.push(`${where}: not JSON: ${(e as Error).message}`);
			continue;
		}
		const own = KINDS[kind].problems(value);
		problems.push(...own.map((p) => `${where}: ${p}`));
		if (!isObj(value)) continue;
		const id = value.id;
		if (typeof id === "string") {
			if (file !== `${id}.json`) problems.push(`${where}: the file must be named after its id (${id}.json)`);
			const first = seen.get(id);
			if (first) problems.push(`${where}: id ${id} is used twice (also in ${first})`);
			else seen.set(id, where);
		}
		if (own.length === 0) entries.push(value);
	}
	entries.sort((a, b) => (String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0));
	return { entries, ids: new Set(seen.keys()), problems };
}

/** The curated order of each kind from order.json (none when it is missing), and what is wrong with it. */
export function loadOrder(root: string): { order: Record<Kind, string[]>; problems: string[] } {
	const order = { connectors: [], plugins: [] } as Record<Kind, string[]>;
	const path = join(root, ORDER_FILE);
	if (!existsSync(path)) return { order, problems: [] };
	const shape = `${ORDER_FILE}: must be {"connectors": [ids], "plugins": [ids]}`;
	let doc: unknown;
	try {
		doc = JSON.parse(readFileSync(path, "utf8"));
	} catch (e) {
		return { order, problems: [`${ORDER_FILE}: not JSON: ${(e as Error).message}`] };
	}
	if (!isObj(doc) || Object.keys(doc).some((k) => !(k in KINDS))) return { order, problems: [shape] };
	for (const kind of Object.keys(KINDS) as Kind[]) {
		const ids = doc[kind] ?? [];
		if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return { order, problems: [shape] };
		order[kind] = ids;
	}
	return { order, problems: [] };
}

/** `entries` (sorted by id) with the ids `first` names moved to the front, in that order. */
function curated(entries: Obj[], first: string[]): Obj[] {
	const rank = new Map(first.map((id, i) => [id, i]));
	const listed = entries.filter((e) => rank.has(String(e.id)));
	listed.sort((a, b) => (rank.get(String(a.id)) as number) - (rank.get(String(b.id)) as number));
	return [...listed, ...entries.filter((e) => !rank.has(String(e.id)))];
}

/** The entry with its fields in the contract's order. */
function ordered(e: Obj, fields: readonly string[]): Obj {
	const out: Obj = {};
	for (const f of fields) if (f in e) out[f] = e[f];
	return out;
}

export function render(kind: Kind, entries: Obj[]): string {
	const doc = { version: 1, [kind]: entries.map((e) => ordered(e, KINDS[kind].fields)) };
	return `${JSON.stringify(doc, null, 2)}\n`;
}

/** Both lists as dist/ would hold them, and every problem found offline. */
export function build(root: string): Built {
	const problems: string[] = [];
	const dist: Record<string, string> = {};
	const entries = {} as Record<Kind, Obj[]>;
	const { order, problems: orderProblems } = loadOrder(root);
	problems.push(...orderProblems);
	for (const kind of Object.keys(KINDS) as Kind[]) {
		const loaded = loadKind(root, kind);
		problems.push(...loaded.problems);
		const named = new Set<string>();
		for (const id of order[kind]) {
			if (named.has(id)) problems.push(`${ORDER_FILE}: ${kind} names ${id} twice`);
			else if (!loaded.ids.has(id)) problems.push(`${ORDER_FILE}: ${kind} names ${id}, which has no entry`);
			named.add(id);
		}
		entries[kind] = curated(loaded.entries, order[kind]);
		const body = render(kind, entries[kind]);
		if (Buffer.byteLength(body) > MAX_LIST_BYTES) problems.push(`dist/${kind}.json: larger than ${MAX_LIST_BYTES / 1024} KB`);
		dist[`${kind}.json`] = body;
	}
	return { dist, entries, problems };
}

/**
 * Puts each plugin's `adds` (what it adds, read from its files at its pin)
 * into the built plugins list. Returns the problems that kept one from being read.
 */
export function withAdds(b: Built, addsOf: (e: Obj) => Obj): string[] {
	const problems: string[] = [];
	const plugins = b.entries.plugins.map((e) => {
		try {
			return { ...e, adds: addsOf(e) };
		} catch (err) {
			problems.push(`plugins/${e.id}.json: cannot read what it adds: ${(err as Error).message}`);
			return e;
		}
	});
	b.entries.plugins = plugins;
	const body = render("plugins", plugins);
	if (Buffer.byteLength(body) > MAX_LIST_BYTES) problems.push(`dist/plugins.json: larger than ${MAX_LIST_BYTES / 1024} KB`);
	b.dist["plugins.json"] = body;
	return problems;
}
