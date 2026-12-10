// The tree hash agentd-plugin-tree-v1, a second implementation of the one in
// the openagentd repository (appv3/crates/plugin-install/src/tree.rs, whose
// doc comment defines it). test/fixtures/tree-hash-vectors.json is a copy of
// that crate's vectors; both must give the same hash for every case.

import { createHash } from "node:crypto";
import { closeSync, lstatSync, openSync, readSync, readdirSync, readlinkSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";

export const FORMAT = "agentd-plugin-tree-v1";

export type Limits = { bytes: number; entries: number };
export const DEFAULT_LIMITS: Limits = { bytes: 100 * 1024 * 1024, entries: 20_000 };

export class TreeError extends Error {}

// biome-ignore lint/suspicious/noControlCharactersInRegex: the point is to find them
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const utf8 = new TextDecoder("utf-8", { fatal: true });

/** Whether `target`, written in the link at `linkRel`, stays inside the plugin folder by its text. */
export function staysInside(linkRel: string, target: string): boolean {
	if (target.startsWith("/") || target.includes("\\")) return false;
	let depth = linkRel.split("/").length - 1;
	for (const part of target.split("/")) {
		if (part === "" || part === ".") continue;
		if (part === "..") {
			depth--;
			if (depth < 0) return false;
		} else depth++;
	}
	return true;
}

function inside(real: string, root: string): boolean {
	return real === root || real.startsWith(root.endsWith(sep) ? root : root + sep);
}

function fileHash(path: string, total: { bytes: number }, limits: Limits): string {
	const h = createHash("sha256");
	const buf = Buffer.alloc(64 * 1024);
	const fd = openSync(path, "r");
	try {
		for (;;) {
			const n = readSync(fd, buf, 0, buf.length, null);
			if (n === 0) break;
			total.bytes += n;
			if (total.bytes > limits.bytes) {
				throw new TreeError(`the plugin is larger than ${limits.bytes / (1024 * 1024)} MB unpacked`);
			}
			h.update(buf.subarray(0, n));
		}
	} finally {
		closeSync(fd);
	}
	return h.digest("hex");
}

/** The tree hash of the plugin folder `root`; throws TreeError for what may not be in a plugin. */
export function treeHash(root: string, limits: Limits = DEFAULT_LIMITS): string {
	const realRoot = realpathSync(root);
	const lines: [Buffer, string][] = [];
	const total = { bytes: 0 };
	const stack: [string, string][] = [[realRoot, ""]];
	while (stack.length) {
		const [dir, relDir] = stack.pop() as [string, string];
		for (const raw of readdirSync(dir, { encoding: "buffer" })) {
			let name: string;
			try {
				name = utf8.decode(raw);
			} catch {
				throw new TreeError(`${relDir}${raw.toString("latin1")} has a name that is not UTF-8`);
			}
			if (relDir === "" && name === ".git") continue;
			if (CONTROL.test(name) || name.includes("\\")) {
				throw new TreeError(`${JSON.stringify(relDir + name)} has a control character or a backslash in its name`);
			}
			const rel = relDir + name;
			if (lines.length >= limits.entries) throw new TreeError(`the plugin is larger than ${limits.entries} files`);
			const full = join(dir, name);
			const st = lstatSync(full);
			let line: string;
			if (st.isSymbolicLink()) {
				const target = readlinkSync(full, { encoding: "utf8" });
				if (target === "" || CONTROL.test(target)) {
					throw new TreeError(`${rel} is a link with an empty target or a control character in it`);
				}
				if (!staysInside(rel, target)) throw new TreeError(`${rel} is a link that leads outside the plugin folder`);
				let real: string;
				try {
					real = realpathSync(full);
				} catch {
					throw new TreeError(`${rel} is a link that cannot be followed`);
				}
				if (!inside(real, realRoot)) throw new TreeError(`${rel} is a link that leads outside the plugin folder`);
				line = `link ${rel}\t${target}\n`;
			} else if (st.isDirectory()) {
				stack.push([full, `${rel}/`]);
				line = `dir ${rel}\n`;
			} else if (st.isFile()) {
				line = `file ${fileHash(full, total, limits)} ${rel}\n`;
			} else {
				throw new TreeError(`${rel} is not a regular file, folder or link`);
			}
			lines.push([Buffer.from(rel, "utf8"), line]);
		}
	}
	lines.sort((a, b) => Buffer.compare(a[0], b[0]));
	const h = createHash("sha256");
	h.update(`${FORMAT}\n`);
	for (const [, line] of lines) h.update(line, "utf8");
	return h.digest("hex");
}
