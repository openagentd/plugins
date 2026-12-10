// The marketplace's checker and builder. Run from the repository root:
//
//   bun marketplace/tool/main.ts build      write marketplace/dist/ from the entries
//   bun marketplace/tool/main.ts check      every rule that needs no network, and a stale dist/
//   bun marketplace/tool/main.ts plugins    fetch each plugin's source at its rev and compare its pins
//   bun marketplace/tool/main.ts connect    test-connect each connector

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { probe } from "./connect.ts";
import { Checkouts, pinProblems } from "./fetch.ts";
import { build, staleDist } from "./list.ts";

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
	mkdirSync(join(ROOT, "dist"), { recursive: true });
	for (const [file, body] of Object.entries(b.dist)) writeFileSync(join(ROOT, "dist", file), body);
	console.log(`built marketplace/dist/: ${counts(b)}`);
	return 0;
}

function cmdCheck(): number {
	const b = build(ROOT);
	const stale = staleDist(ROOT, b).map((f) => `marketplace/${f} is stale: run make marketplace and commit it`);
	if (report([...b.problems, ...stale])) return 1;
	console.log(`✓ ${counts(b)}; dist/ is up to date`);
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

const cmd = process.argv[2];
if (cmd === "build") process.exit(cmdBuild());
else if (cmd === "check") process.exit(cmdCheck());
else if (cmd === "plugins") process.exit(cmdPlugins());
else if (cmd === "connect") process.exit(await cmdConnect());
else {
	console.error("usage: bun marketplace/tool/main.ts build | check | plugins | connect");
	process.exit(2);
}
