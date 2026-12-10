#!/usr/bin/env node
// Runs the Antigravity CLI (`agy --print`) on one task. See runner.mjs and `--help`.
import { main, short } from "./runner.mjs";

const MODE = {
  "full-auto": ["--dangerously-skip-permissions"],
  edit: ["--mode=accept-edits"],
  // agy has no read-only mode; plan mode writes a plan for review instead of changing the project.
  "read-only": ["--mode=plan"],
};

/** The first string parameter of a tool step (a file, a command, a URL). */
function target(info) {
  for (const v of Object.values(info?.parameters ?? {})) if (typeof v === "string" && v) return v;
  return "";
}

export const adapter = {
  title: "Antigravity",
  bin: "agy",
  script: "agy.mjs",
  effort: "low, medium, high, xhigh, max",
  args(o, task) {
    // `--print=<task>` keeps a task that starts with "-" from being read as a flag; agy does not read stdin.
    const args = [`--print=${task}`, "--output-format=stream-json", ...MODE[o.mode]];
    if (o.model) args.push(`--model=${o.model}`);
    if (o.effort) args.push(`--effort=${o.effort}`);
    if (o.resume) args.push(`--conversation=${o.resume}`);
    return { args };
  },
  event(ev, state, say) {
    if (ev.conversation_id) state.session = ev.conversation_id;
    if (ev.event === "step_update") {
      const s = ev.step_update ?? {};
      if (s.step_type === "tool" && s.state === "DONE") say(`${s.tool_name} ${short(target(s.tool_info))}`.trim());
      else if (s.step_type === "agent_response" && s.text_delta) {
        state.texts ??= new Map();
        state.texts.set(s.step_index, (state.texts.get(s.step_index) ?? "") + s.text_delta);
      }
    } else if (ev.event === "result") {
      const r = ev.result ?? {};
      if (r.conversation_id) state.session = r.conversation_id;
      if (typeof r.response === "string") state.answer = r.response;
      if (r.status && r.status !== "SUCCESS") state.error = `Antigravity ended with status ${r.status}`;
    }
  },
  finish(state) {
    // Plan mode ends without a result event: the last message is the answer.
    if (state.answer === null && state.texts?.size) state.answer = [...state.texts.values()].pop();
  },
};

if (/[\\/]agy\.mjs$/.test(process.argv[1] ?? "")) {
  process.exitCode = await main(adapter);
}
