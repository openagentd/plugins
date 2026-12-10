#!/usr/bin/env node
// Runs Codex (`codex exec --json`) on one task. See runner.mjs and `--help`.
import { main, short } from "./runner.mjs";

const MODE = {
  "full-auto": ["--dangerously-bypass-approvals-and-sandbox"],
  edit: ["--sandbox", "workspace-write"],
  "read-only": ["--sandbox", "read-only"],
};

export const adapter = {
  title: "Codex",
  bin: "codex",
  script: "codex.mjs",
  effort: "minimal, low, medium, high, xhigh",
  args(o, task, cwd) {
    // Options go before `resume`: Codex applies -C and the sandbox given there to a resumed session too.
    const args = ["exec", "--json", "--skip-git-repo-check", "-C", cwd, ...MODE[o.mode]];
    if (o.model) args.push("-m", o.model);
    if (o.effort) args.push("-c", `model_reasoning_effort="${o.effort}"`);
    if (o.resume) args.push("resume", o.resume);
    args.push("-"); // the task comes from stdin
    return { args, input: task };
  },
  event(ev, state, say) {
    const item = ev.item ?? {};
    switch (ev.type) {
      case "thread.started":
        if (ev.thread_id) state.session = ev.thread_id;
        break;
      case "item.started":
        if (item.type === "command_execution") say(`$ ${short(item.command)}`);
        break;
      case "item.completed":
        if (item.type === "agent_message" && typeof item.text === "string") state.answer = item.text;
        else if (item.type === "file_change") say(`edited ${(item.changes ?? []).map((c) => c.path).join(", ")}`);
        else if (item.type === "mcp_tool_call") say(`${item.server}.${item.tool}`);
        else if (item.type === "web_search") say(`searched: ${short(item.query)}`);
        else if (item.type === "command_execution" && item.exit_code) say(`  exit ${item.exit_code}`);
        else if (item.type === "error") say(`error: ${short(item.message)}`);
        break;
      case "turn.failed":
        state.error = `Codex turn failed: ${ev.error?.message ?? "unknown error"}`;
        break;
      case "error":
        say(`error: ${short(ev.message)}`);
        state.lastError = ev.message;
        break;
    }
  },
  finish(state) {
    if (state.answer === null && !state.error && state.lastError) state.error = `Codex: ${state.lastError}`;
  },
};

if (/[\\/]codex\.mjs$/.test(process.argv[1] ?? "")) {
  process.exitCode = await main(adapter);
}
