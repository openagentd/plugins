// The marketplace's checker and builder. Run from the repository root:
//
//   bun marketplace/tool/main.ts build      write marketplace/dist/ from the entries (CI publishes it to the dist branch)
//   bun marketplace/tool/main.ts check      every rule that needs no network
//   bun marketplace/tool/main.ts plugins    fetch each plugin's source at its rev and compare its pins
//   bun marketplace/tool/main.ts connect    test-connect each connector
//   bun marketplace/tool/main.ts pin <id>   point a first-party plugin's entry at HEAD
//   bun marketplace/tool/main.ts summary --base <commit> --author <login> [--repo <path>]
//                                           Markdown for a pull request's reviewer
//   bun marketplace/tool/main.ts first-party --base <commit> [--repo <path>] [--capability-change]
//                                           the gate for a pull request that changes plugins/<name>/

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { adds, readCaps } from "./caps.ts";
import { probe } from "./connect.ts";
import { Checkouts, pinProblems } from "./fetch.ts";
import { LABEL, firstPartyGate } from "./firstparty.ts";
import { keybindingProblems } from "./keys.ts";
import { build, withAdds } from "./list.ts";
import { pin } from "./pin.ts";
import { summary } from "./summary.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function report(problems: string[]): number {
	for (const p of problems) console.log(`✗ ${p}`);
	return problems.length ? 1 : 0;
}

function counts(b: ReturnType<typeof build>): string {
	return `${b.entries.connectors.length} connectors, ${b.entries.plugins.length} plugins`;
}

function cmdBuild(): number {
	const b = build(ROOT);
	if (report(b.problems)) return 1;
	// Each plugin's `adds` is read at its pin, so the build fetches every plugin.
	const checkouts = new Checkouts();
	const problems = withAdds(b, (e) => {
		const pins = pinProblems(e, checkouts);
		if (pins.length) throw new Error(pins.join("; "));
		return adds(readCaps(join(checkouts.get(String(e.source), String(e.rev)), typeof e.path === "string" ? e.path : "")));
	});
	if (report(problems)) return 1;
	mkdirSync(join(ROOT, "dist"), { recursive: true });
	for (const [file, body] of Object.entries(b.dist)) writeFileSync(join(ROOT, "dist", file), body);
	console.log(`built marketplace/dist/: ${counts(b)}`);
	return 0;
}

function cmdCheck(): number {
	const b = build(ROOT);
	if (report(b.problems)) return 1;
	console.log(`✓ ${counts(b)}`);
	return 0;
}

function cmdPlugins(): number {
	const b = build(ROOT);
	if (report(b.problems)) return 1;
	const checkouts = new Checkouts();
	let failed = 0;
	for (const e of b.entries.plugins) {
		const problems = pinProblems(e, checkouts);
		if (problems.length) failed++;
		console.log(`${problems.length ? "✗" : "✓"} ${String(e.id).padEnd(24)} ${problems.join("; ") || `${e.path ?? "."} at ${e.rev} matches`}`);
		if (problems.length) continue;
		// Warnings only: the app loads the plugin and skips these keys.
		try {
			const folder = join(checkouts.get(String(e.source), String(e.rev)), typeof e.path === "string" ? e.path : "");
			for (const w of keybindingProblems(JSON.parse(readFileSync(join(folder, "plugin.json"), "utf8")))) console.log(`  ⚠ ${w}`);
		} catch {
			// pinProblems already read the manifest; nothing more to say.
		}
	}
	return failed ? 1 : 0;
}

async function cmdConnect(): Promise<number> {
	const b = build(ROOT);
	if (report(b.problems)) return 1;
	const results = await Promise.all(b.entries.connectors.map(probe));
	let failed = 0;
	b.entries.connectors.forEach((e, i) => {
		const [ok, why] = results[i] ?? [false, "not checked"];
		if (!ok) failed++;
		console.log(`${ok ? "✓" : "✗"} ${String(e.id).padEnd(18)} ${why}`);
	});
	return failed ? 1 : 0;
}

function cmdPin(id: string | undefined): number {
	if (!id) {
		console.error("usage: make pin PLUGIN=<id>");
		return 2;
	}
	try {
		const { rev, sha256 } = pin(join(ROOT, ".."), id);
		console.log(`pinned ${id} at ${rev}, sha256 ${sha256}`);
		return 0;
	} catch (e) {
		console.log(`✗ ${(e as Error).message}`);
		return 1;
	}
}

function cmdSummary(args: string[]): number {
	const opt = (name: string) => {
		const i = args.indexOf(`--${name}`);
		return i >= 0 ? args[i + 1] : undefined;
	};
	const base = opt("base");
	const author = opt("author");
	if (!base || !author) {
		console.error("usage: bun marketplace/tool/main.ts summary --base <commit> --author <login> [--repo <path>]");
		return 2;
	}
	process.stdout.write(summary(opt("repo") ?? join(ROOT, ".."), base, author));
	return 0;
}

function cmdFirstParty(args: string[]): number {
	const i = args.indexOf("--base");
	const base = i >= 0 ? args[i + 1] : undefined;
	const r = args.indexOf("--repo");
	if (!base) {
		console.error("usage: bun marketplace/tool/main.ts first-party --base <commit> [--repo <path>] [--capability-change]");
		return 2;
	}
	const { problems, warnings, notes } = firstPartyGate(r >= 0 ? (args[r + 1] as string) : join(ROOT, ".."), base, args.includes(`--${LABEL}`));
	console.log("## First-party plugins in this pull request\n");
	for (const n of notes) console.log(`- ✓ ${n}`);
	for (const w of warnings) console.log(`- ⚠ ${w}`);
	for (const p of problems) console.log(`- ✗ ${p}`);
	return problems.length ? 1 : 0;
}

const cmd = process.argv[2];
if (cmd === "build") process.exit(cmdBuild());
else if (cmd === "check") process.exit(cmdCheck());
else if (cmd === "plugins") process.exit(cmdPlugins());
else if (cmd === "connect") process.exit(await cmdConnect());
else if (cmd === "pin") process.exit(cmdPin(process.argv[3]));
else if (cmd === "summary") process.exit(cmdSummary(process.argv.slice(3)));
else if (cmd === "first-party") process.exit(cmdFirstParty(process.argv.slice(3)));
else {
	console.error("usage: bun marketplace/tool/main.ts build | check | plugins | connect | pin <id> | summary … | first-party …");
	process.exit(2);
}
