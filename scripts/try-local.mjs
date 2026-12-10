#!/usr/bin/env node
// Tries plugin folders on a local OpenAgentd build before a release: starts a
// server from that build with your configuration and saved sign-ins, but its
// own data folder and a plugin folder holding only the plugins under test, so
// your app's sessions and installed plugins are untouched. Then it checks that
// each plugin runs, that each provider lists models and usage, and runs one
// turn per model.
//
//   node scripts/try-local.mjs --agentd <path to agentd> --plugin media-generation \
//     --plugin secret-scrubber --model <provider:model>
//
// --prompt sets the turn's prompt; --keep leaves the server running and prints its address.
import { spawn } from "node:child_process"
import { cpSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, statSync, writeFileSync } from "node:fs"
import { randomBytes } from "node:crypto"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const argv = process.argv.slice(2)
const all = (n) => argv.flatMap((a, i) => (a === `--${n}` ? [argv[i + 1]] : []))
const opt = (n, d) => all(n).at(-1) ?? d
const agentd = opt("agentd", "agentd")
// A bare name (media-generation) is that plugin in this repository's plugins/ folder; anything else is a path.
const repoPlugins = join(dirname(fileURLToPath(import.meta.url)), "..", "plugins")
const plugins = all("plugin").map((p) => (!p.includes("/") && existsSync(join(repoPlugins, p)) ? join(repoPlugins, p) : resolve(p)))
const models = all("model")
const keep = argv.includes("--keep")
if (!plugins.length) {
  console.error("usage: try-local.mjs --agentd <path> --plugin <name or folder>… [--model provider:model]… [--prompt text] [--keep]")
  process.exit(2)
}

const dir = mkdtempSync(join(tmpdir(), "oad-try-"))
const pluginsDir = join(dir, "plugins")
for (const p of plugins) cpSync(p, join(pluginsDir, basename(p)), { recursive: true, filter: (s) => !/\/(test|node_modules)(\/|$)/.test(s) })
const port = await new Promise((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)) }) })
const key = randomBytes(24).toString("hex")
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("OPENAGENTD_")))
Object.assign(env, {
  OPENAGENTD_ENV: "production",
  OPENAGENTD_DATA_DIR: join(dir, "data"),
  OPENAGENTD_STATE_DIR: join(dir, "state"),
  OPENAGENTD_CACHE_DIR: join(dir, "cache"),
  OPENAGENTD_WORKSPACE_DIR: join(dir, "workspace"),
  OPENAGENTD_PLUGINS_DIRS: pluginsDir,
  OPENAGENTD_ACCESS_KEY: key,
})
const log = join(dir, "server.log")
const server = spawn(agentd, ["server", "serve", "--port", String(port)], { env, stdio: ["ignore", openSync(log, "a"), openSync(log, "a")] })
const base = `http://127.0.0.1:${port}/api`
const stop = () => { if (!keep) server.kill() }
process.on("exit", stop)

const results = []
const report = (ok, what, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"} ${what}${detail ? `: ${detail}` : ""}`) }
async function api(method, path, body, type) {
  const headers = { authorization: `Bearer ${key}` }
  if (type) headers["content-type"] = type
  const res = await fetch(base + path, { method, headers, body })
  const text = await res.text()
  let data
  try { data = text ? JSON.parse(text) : {} } catch { data = { raw: text } }
  return { ok: res.ok, status: res.status, data }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let ready = false
for (let i = 0; i < 120 && !ready; i++) {
  try { ready = (await api("GET", "/health/ready")).ok } catch {}
  if (!ready) await sleep(500)
}
if (!ready) { report(false, "server starts", `see ${log}`); process.exit(1) }
console.log(`server ${agentd} on :${port}, data in ${dir}`)

// 1. Every plugin folder loaded and runs, with no errors.
const listed = (await api("GET", "/plugins")).data
for (const p of plugins) {
  // A single-file plugin (the old format) has no bundle entry; compare runs use it.
  if (!statSync(p).isDirectory()) { console.log(`note  ${basename(p)} is a single-file plugin; not checked as a folder`); continue }
  const name = JSON.parse(readFileSync(join(p, "plugin.json"), "utf8")).name
  const b = (listed.bundles ?? []).find((x) => x.name === name)
  report(!!b && b.state === "running" && !(b.errors ?? []).length, `plugin ${name} runs`, b ? `${b.state}${b.errors?.length ? " " + b.errors.join("; ") : ""}${b.warnings?.length ? " (warnings: " + b.warnings.join("; ") + ")" : ""}` : "not listed")
}

// 2. Each provider a plugin adds lists models (and usage, when it reports any).
const providerIds = [...new Set(models.map((m) => m.split(":")[0]))]
for (const id of providerIds) {
  const m = await api("POST", `/settings/providers/${encodeURIComponent(id)}/models`, "{}", "application/json")
  const raw = m.data.models ?? m.data.items ?? m.data
  const names = Array.isArray(raw) ? raw.map((x) => (typeof x === "string" ? x : x.id ?? x.name)).filter(Boolean) : []
  report(m.ok && names.length > 0, `provider ${id} lists models`, m.ok ? `${names.length}: ${names.slice(0, 12).join(", ")}` : `${m.status} ${JSON.stringify(m.data).slice(0, 200)}`)
  const u = await api("GET", `/settings/providers/${encodeURIComponent(id)}/usage`)
  report(u.ok, `provider ${id} reports usage`, u.ok ? JSON.stringify(u.data).slice(0, 160) : `${u.status} ${JSON.stringify(u.data).slice(0, 160)}`)
}

// 3. One turn per model; the reply must arrive. With secret-scrubber loaded the
// turn also runs a command that prints a fake key, and the key must not reach the model.
const scrubber = plugins.some((p) => basename(p) === "secret-scrubber")
const fake = "sk-live-" + randomBytes(12).toString("hex")
const prompt = opt("prompt", scrubber
  ? `Run this exact shell command once: echo "OPENAI_API_KEY=${fake}". Then reply with only the output you received, verbatim.`
  : "Reply with the single word: pong")
const ws = join(dir, "workspace", "try")
mkdirSync(ws, { recursive: true })
for (const model of models) {
  const form = new FormData()
  form.set("workspace", ws)
  form.set("message", prompt)
  form.set("model", model)
  form.set("interaction_mode", "code")
  form.set("one_shot_run", "true")
  const sent = await api("POST", "/agent/chat", form)
  if (!sent.ok) { report(false, `turn on ${model}`, `${sent.status} ${JSON.stringify(sent.data).slice(0, 200)}`); continue }
  const id = sent.data.session_id
  let lead
  const start = Date.now()
  for (let seen = false; Date.now() - start < 240_000;) {
    await sleep(1500)
    lead = (await api("GET", `/agent/${id}/history`)).data.lead
    seen ||= lead?.running
    const last = lead?.messages?.at(-1)
    if (lead && !lead.running && (seen || Date.now() - start > 10_000) && last?.role === "assistant" && last.content) break
  }
  const reply = lead?.messages?.filter((m) => m.role === "assistant" && m.content).at(-1)?.content ?? ""
  report(!!reply, `turn on ${model}`, `${((Date.now() - start) / 1000).toFixed(0)}s, reply: ${reply.replace(/\s+/g, " ").slice(0, 120)}`)
  if (scrubber) {
    // Everything after the prompt: tool results and replies, in whatever shape the history keeps them.
    const after = JSON.stringify((lead?.messages ?? []).filter((m) => m.role !== "user"))
    const ran = after.includes("OPENAI_API_KEY=")
    report(ran && !after.includes(fake), `secret-scrubber hides the key on ${model}`, ran ? (after.includes(fake) ? "the key reached the model" : "the key never reached the model") : "the command did not run")
  }
}

writeFileSync(join(dir, "result.txt"), results.map((r) => (r ? "PASS" : "FAIL")).join("\n"))
const failed = results.filter((r) => !r).length
console.log(`\n${results.length - failed}/${results.length} passed. Server log: ${log}`)
if (keep) console.log(`still running: ${base} (key in the env of pid ${server.pid}); kill ${server.pid} when done`)
process.exit(failed ? 1 : 0)
