// A plugin's keybindings checked the app's way, so an author learns of a key
// the app would drop without a word: its spelling must parse like the app's
// `normalize_key` (appv3/crates/core/src/keybindings.rs), it may not take a
// reserved editing or quit key, and its command must be one of the plugin's
// own commands.

import { type Obj, isObj } from "./rules.ts";

const NAMED_KEYS = [
	"ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", "Tab", "Backspace", "Delete", "Home", "End",
	"PageUp", "PageDown", "Space", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12",
];

/** Copy, cut, paste, select all, undo, redo and quit, after Mod or Ctrl: the app's `RESERVED_KEYS`. */
export const RESERVED_KEYS = ["C", "X", "V", "A", "Z", "Shift+Z", "Y", "Q"];

/** Why the app would not take `raw` as a key, or null when it would. */
export function keyProblem(raw: string): string | null {
	let parts = raw.split("+").map((p) => p.trim());
	let key = parts.pop() ?? "";
	if (key === "" && parts.at(-1) === "") {
		parts = parts.slice(0, -1);
		key = "+";
	}
	if (!key && !parts.length) return "empty key";
	let mod = false;
	let ctrl = false;
	let alt = false;
	let shift = false;
	for (const m of parts) {
		const p = m.toLowerCase();
		if (["mod", "cmd", "cmdorctrl"].includes(p)) mod = true;
		else if (["ctrl", "control"].includes(p)) ctrl = true;
		else if (["alt", "option"].includes(p)) alt = true;
		else if (p === "shift") shift = true;
		else return `unknown modifier '${p}'`;
	}
	if (!mod && !ctrl) return "needs Mod or Ctrl, so it never fires while someone types";
	if (mod && ctrl) return "has both Mod and Ctrl; use one";
	if ([...key].length !== 1 && !NAMED_KEYS.some((n) => n.toLowerCase() === key.toLowerCase())) return `unknown key '${key}'`;
	const rest = [alt && "Alt", shift && "Shift", key.toUpperCase()].filter(Boolean).join("+");
	if (RESERVED_KEYS.includes(rest)) return "is kept for copy, paste, undo and quit";
	return null;
}

/** One line per keybinding in `manifest` the app would ignore. */
export function keybindingProblems(manifest: unknown): string[] {
	const ns = isObj(manifest) && isObj(manifest.extensions) ? manifest.extensions["dev.openagentd"] : undefined;
	const c: Obj = isObj(ns) && isObj(ns.contributes) ? ns.contributes : {};
	const commands = new Set((Array.isArray(c.commands) ? c.commands.filter(isObj) : []).map((x) => x.id));
	const out: string[] = [];
	for (const k of Array.isArray(c.keybindings) ? c.keybindings.filter(isObj) : []) {
		const key = String(k.key);
		const why = typeof k.key === "string" ? keyProblem(k.key) : "is not a string";
		if (why) out.push(`keybinding ${key} → ${String(k.command)}: the key ${why}; the app ignores it`);
		if (!commands.has(k.command)) out.push(`keybinding ${key} → ${String(k.command)}: not one of the plugin's commands; the app ignores it`);
	}
	return out;
}
