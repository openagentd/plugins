// Reads marketplace/connectors/*.json and marketplace/plugins/*.json, one
// entry per file named after its id, and builds the two lists the site
// serves: dist/connectors.json and dist/plugins.json (contract v1).

import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CONNECTOR_FIELDS, type Obj, PLUGIN_FIELDS, connectorProblems, isObj, pluginProblems } from "./rules.ts";

/** The most a list may weigh; the app refuses a bigger one. */
export const MAX_LIST_BYTES = 512 * 1024;

export const KINDS = {
	connectors: { fields: CONNECTOR_FIELDS as readonly string[], problems: connectorProblems },
	plugins: { fields: PLUGIN_FIELDS as readonly string[], problems: pluginProblems },
} as const;
export type Kind = keyof typeof KINDS;

export type Built = {
	/** File name under dist/ → its exact contents. */
	dist: Record<string, string>;
	entries: Record<Kind, Obj[]>;
	problems: string[];
};

/** The entries of one kind, sorted by id, and what is wrong with them. */
export function loadKind(root: string, kind: Kind): { entries: Obj[]; problems: string[] } {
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
	return { entries, problems };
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
	for (const kind of Object.keys(KINDS) as Kind[]) {
		const loaded = loadKind(root, kind);
		problems.push(...loaded.problems);
		entries[kind] = loaded.entries;
		const body = render(kind, loaded.entries);
		if (Buffer.byteLength(body) > MAX_LIST_BYTES) problems.push(`dist/${kind}.json: larger than ${MAX_LIST_BYTES / 1024} KB`);
		dist[`${kind}.json`] = body;
	}
	return { dist, entries, problems };
}

/** The dist/ files that differ from a fresh build. */
export function staleDist(root: string, built: Built): string[] {
	return Object.entries(built.dist)
		.filter(([file, body]) => {
			const path = join(root, "dist", file);
			return !existsSync(path) || readFileSync(path, "utf8") !== body;
		})
		.map(([file]) => `dist/${file}`);
}
