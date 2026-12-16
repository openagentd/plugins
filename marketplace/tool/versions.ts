// App versions a plugin entry must agree with: its `min_app`, the range its
// manifest names in `extensions["dev.openagentd"].engines.openagentd`, and the
// first app release that understands each manifest feature it uses.
//
// The range syntax is the app's own (appv3/crates/plugins/src/contributes.rs,
// `engines_allow`): space-separated comparators, each `>=`, `<=`, `>`, `<` or
// `=` and a version of one to three numbers; a bare version means `>=`.

import { type Obj, isObj } from "./rules.ts";

/** The first app version that understands each manifest feature. Add a row when the app gains one. */
export const FEATURE_SINCE: Record<string, string> = {
	"contributes.keybindings": "4.1.0",
	"contributes.themes": "4.1.0",
};

/** `[major, minor, patch]` of "4", "4.1" or "4.1.0" (a `-pre` or `+build` suffix is ignored), or null. */
export function versionParts(text: string): [number, number, number] | null {
	const core = text.split(/[-+]/)[0] ?? "";
	const parts = core.split(".");
	if (parts.length > 3 || !parts.every((p) => /^\d+$/.test(p))) return null;
	const n = parts.map(Number);
	return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0];
}

function compare(a: number[], b: number[]): number {
	for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
	return 0;
}

/** Whether `version` satisfies every comparator in `range`; throws on a range the app would refuse. */
export function enginesAllow(range: string, version: string): boolean {
	const have = versionParts(version);
	if (!have) throw new Error(`not a version: ${version}`);
	const comparators = range.trim().split(/\s+/).filter(Boolean);
	if (!comparators.length) throw new Error("engines.openagentd is empty");
	return comparators.every((c) => {
		const op = [">=", "<=", ">", "<", "="].find((o) => c.startsWith(o)) ?? "";
		const want = versionParts(c.slice(op.length));
		if (!want) throw new Error(`engines.openagentd: '${c.slice(0, 40)}' is not a version comparator`);
		const d = compare(have, want);
		return op === "<=" ? d <= 0 : op === ">" ? d > 0 : op === "<" ? d < 0 : op === "=" ? d === 0 : d >= 0;
	});
}

/** The manifest features named in FEATURE_SINCE that `manifest` uses. */
export function featuresUsed(manifest: Obj): string[] {
	const ns = isObj(manifest.extensions) ? manifest.extensions["dev.openagentd"] : undefined;
	const contributes = isObj(ns) && isObj(ns.contributes) ? ns.contributes : {};
	return Object.keys(FEATURE_SINCE).filter((f) => {
		const [top, key] = f.split(".") as [string, string];
		return top === "contributes" && key in contributes;
	});
}

/** Problems between an entry's `min_app` and its manifest's engines range and features; empty when they agree. */
export function versionProblems(entry: Obj, manifest: Obj): string[] {
	const p: string[] = [];
	const minApp = typeof entry.min_app === "string" ? entry.min_app : undefined;
	const ns = isObj(manifest.extensions) ? manifest.extensions["dev.openagentd"] : undefined;
	const engines = isObj(ns) && isObj(ns.engines) ? ns.engines.openagentd : undefined;
	if (engines !== undefined) {
		if (typeof engines !== "string") p.push('engines.openagentd in plugin.json must be a string such as ">=4.1.0"');
		else if (!minApp) p.push(`min_app is required: plugin.json names the app versions ${engines}`);
		else {
			try {
				if (!enginesAllow(engines, minApp)) p.push(`min_app ${minApp} is outside the app versions plugin.json names (${engines})`);
			} catch (e) {
				p.push(`plugin.json: ${(e as Error).message}`);
			}
		}
	}
	for (const f of featuresUsed(manifest)) {
		const since = FEATURE_SINCE[f] as string;
		const have = minApp ? versionParts(minApp) : null;
		const need = versionParts(since) as number[];
		if (!have || compare(have, need) < 0) p.push(`plugin.json uses ${f}, which needs min_app ${since} or newer`);
	}
	return p;
}
