#!/usr/bin/env node
// Runs Claude Code (`claude -p`) on one task. See runner.mjs and `--help`.
import { main, short } from "./runner.mjs";

const MODE = {
  "full-auto": ["--dangerously-skip-permissions"],
  edit: ["--permission-mode", "acceptEdits"],
  "read-only": ["--permission-mode", "plan"],
};

/** The most telling argument of a tool call. */
function target(input) {
  if (!input || typeof input !== "object") return "";
  for (const k of ["command", "file_path", "path", "pattern", "url", "query", "description", "prompt"]) {
    if (typeof input[k] === "string" && input[k]) return input[k];
  }
  return JSON.stringify(input);
}

export const adapter = {
  title: "Claude Code",
  bin: "claude",
  script: "claude.mjs",
  effort: "low, medium, high, xhigh, max",
  args(o, task) {
    const args = ["-p", "--output-format", "stream-json", "--verbose", ...MODE[o.mode]];
    if (o.model) args.push("--model", o.model);
    if (o.effort) args.push("--effort", o.effort);
    if (o.resume) args.push("--resume", o.resume);
    // The task goes through stdin: no length limit, and no risk of it being read as a flag.
    return { args, input: task };
  },
  event(ev, state, say) {
    if (ev.session_id) state.session = ev.session_id;
    if (ev.type === "system" && ev.subtype === "init") {
      if (ev.model) state.model = ev.model;
    } else if (ev.type === "assistant") {
      for (const block of ev.message?.content ?? []) {
        if (block.type === "tool_use") say(`${block.name}: ${short(target(block.input))}`);
        else if (block.type === "text" && block.text?.trim()) say(`says: ${short(block.text)}`);
      }
    } else if (ev.type === "result") {
      if (typeof ev.result === "string") state.answer = ev.result;
      if (typeof ev.total_cost_usd === "number") state.cost = ev.total_cost_usd;
      if (ev.is_error || (ev.subtype && ev.subtype !== "success")) state.error = `Claude Code ended with ${ev.subtype ?? "an error"}${ev.result ? "" : " and no answer"}`;
    }
  },
};

if (/[\\/]claude\.mjs$/.test(process.argv[1] ?? "")) {
  process.exitCode = await main(adapter);
}
