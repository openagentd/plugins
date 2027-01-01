import { bundle, credentialStore, crypto, defineTool, fetch, fs, HttpError, log, settings, ValueError, type Plugin } from "openagentd";
import { bucketContexts, cacheOf, catalogQuery, CAPABILITIES, CONTEXT_PROBES, isStale, KINDS, type CachedCatalog, type ModelEntry, type Scope, normalizeBaseUrl, parseCache, parseCatalog, perMillion, scopeModels, splitList } from "./catalog.ts";
import { buildRequest, mapError, newToolCallState, parseResponse, parseStreamEvent, type HttpErrorInfo, type ModelCall } from "./openai.ts";
import { overlayEntries, overlayYaml, registryTarget, unmappedModels } from "./registry.ts";
import { parseUsage, usageRefusal } from "./usage.ts";
import { parseOverrides, wireFor, type Wire } from "./wire.ts";

const PROVIDER_ID = "omniroute", LABEL = "OmniRoute (community)", BASE_URL_FIELD = "OMNIROUTE_BASE_URL", API_KEY_FIELD = "OMNIROUTE_API_KEY", DEFAULT_BASE_URL = "http://localhost:20128", CACHE_FILE = "catalog.json";
type Settings = Record<string, unknown>;
type CredStore = { get(name: string, dflt?: string): string };
const str = (s: Settings, key: string, dflt = ""): string => { const v = s[key]; return typeof v === "string" && v.trim() !== "" ? v.trim() : dflt; };
const int = (s: Settings, key: string, dflt: number): number => { const raw = str(s, key, ""); if (raw === "") return dflt; const n = Number(raw); return Number.isFinite(n) && n >= 0 ? n : dflt; };
const baseUrlOf = (store: CredStore): string => normalizeBaseUrl(store.get(BASE_URL_FIELD, "")) || DEFAULT_BASE_URL;
function apiKeyOf(store: CredStore): string {
  const key = store.get(API_KEY_FIELD, "").trim();
  if (!key) throw new ValueError(`No OmniRoute API key is saved. Add one under Settings → Models → ${LABEL} (make one in the OmniRoute dashboard under API Keys).`);
  return key;
}
const ownStore = (): CredStore => credentialStore(PROVIDER_ID);
function scopeOf(s: Settings): Scope {
  const kind = str(s, "catalog_kind", "chat"), minContext = int(s, "catalog_min_context", 0);
  return { allow: splitList(s.model_allow), deny: splitList(s.model_deny), kind: kind === "all" ? undefined : KINDS.includes(kind) ? kind : "chat", capabilities: splitList(s.catalog_capabilities).filter((c) => CAPABILITIES.includes(c)), minContext: minContext > 0 ? minContext : undefined, prefix: str(s, "catalog_prefix", "alias") };
}
function extraHeaders(s: Settings): Record<string, string> {
  const out: Record<string, string> = {};
  for (const entry of splitList(s.request_headers)) {
    const at = entry.indexOf(":"); if (at <= 0) continue;
    const name = entry.slice(0, at).trim(), value = entry.slice(at + 1).trim();
    if (name && value) out[name] = value;
  }
  return out;
}
const cachePath = () => (bundle ? `${bundle.dataDir}/${CACHE_FILE}` : "");
function readCache(): CachedCatalog | null {
  const path = cachePath(); if (!path) return null;
  try { return parseCache(fs.readText(path)); } catch (e) { log.debug(`omniroute: could not read the catalog cache (${(e as Error)?.message ?? e})`); return null; }
}
function writeCache(cache: CachedCatalog): void {
  const path = cachePath(); if (!path) return;
  try { fs.writeText(path, JSON.stringify(cache)); } catch (e) { log.warn(`omniroute: could not save the catalog cache (${(e as Error)?.message ?? e})`); }
}
let catalogCache: CachedCatalog | null = readCache();
const refreshing = new Set<string>();
// Store only the fingerprint, not the gateway URL or raw settings.
const catalogKey = (base: string, scope: Scope): string => crypto.sha256Hex(JSON.stringify([base, catalogQuery(scope), scope.allow, scope.deny]));
const matchingCache = (key: string): CachedCatalog | null => catalogCache?.config_key === key ? catalogCache : null;
const savedCatalogKey = (s: Settings): string => catalogKey(baseUrlOf(ownStore()), scopeOf(s));
interface Call { path: string; method?: string; json?: unknown; timeout?: number; allowRefusal?: boolean; credentials?: CredStore; base?: string; }
async function gateway({ path, method = "GET", json, timeout = 60_000, allowRefusal = false, credentials = ownStore(), base = baseUrlOf(credentials) }: Call): Promise<any> {
  const key = apiKeyOf(credentials);
  const res = await fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${key}`, Accept: "application/json" }, ...(json === undefined ? {} : { json }), timeout });
  const text = await res.text(); let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!res.ok) {
    if (allowRefusal && usageRefusal(body)) return body;
    const headers = res.headers.entries(), mapped = mapError({ status: res.status, url: path, headers, body: text, stream: false }, "");
    throw new HttpError(res.status, mapped.message, { body: text, headers });
  }
  return body;
}
const callError = (e: unknown): string => `Error: ${(e as Error)?.message ?? String(e)}`;
async function refreshCatalog(s: Settings, credentials = ownStore()): Promise<ModelEntry[]> {
  const base = baseUrlOf(credentials), scope = scopeOf(s), key = catalogKey(base, scope);
  const body = await gateway({ path: `/v1/models?${catalogQuery(scope)}`, credentials, base });
  const models = scopeModels(parseCatalog(body), scope);
  // A discovery preview or an older in-flight request can return its own results,
  // but must not replace the catalogue for the saved configuration.
  if (key === savedCatalogKey(settings())) {
    catalogCache = cacheOf(models, key, Date.now());
    writeCache(catalogCache);
  }
  return models;
}
function refreshInBackground(s: Settings, key: string): void {
  if (refreshing.has(key)) return;
  refreshing.add(key);
  refreshCatalog(s).then((m) => log.debug(`omniroute: catalog refreshed, ${m.length} models`)).catch((e) => log.debug(`omniroute: background catalog refresh failed (${(e as Error)?.message ?? e})`)).finally(() => { refreshing.delete(key); });
}
async function probeContexts(ids: string[], s: Settings): Promise<Record<string, number>> {
  const wanted = new Set(ids), kind = scopeOf(s).kind, passed: { threshold: number; ids: string[] }[] = [];
  for (const threshold of CONTEXT_PROBES) {
    const body = await gateway({ path: "/v1/models/query", method: "POST", json: { min_context: threshold, limit: 100, ...(kind ? { kind } : {}) } });
    const hits = parseCatalog(body).map((m) => m.id).filter((id) => wanted.has(id));
    passed.push({ threshold, ids: hits }); if (!hits.length) break;
  }
  return bucketContexts(passed);
}
const wireOf = (model: string, s: Settings, catalog: ModelEntry[]): Wire => wireFor(model, { mode: str(s, "wire", "auto"), overrides: parseOverrides(splitList(s.wire_overrides)), catalog });
const provider = {
  id: PROVIDER_ID, label: LABEL, description: "An OmniRoute gateway, remote or on this machine: one endpoint in front of your providers, with its own routing, fallback and combos.", kind: "api_key" as const, docsUrl: "https://github.com/cheaper-inference/OmniRoute",
  credentials: [{ name: BASE_URL_FIELD, label: "Gateway URL", secret: false, required: true, placeholder: "https://gateway.example.com or http://localhost:20128" }, { name: API_KEY_FIELD, label: "API key", secret: true, required: true, placeholder: "An OmniRoute key, from its dashboard under API Keys" }],
  isConfigured(credentials: any) { return !!credentials.get(BASE_URL_FIELD, "").trim() && !!credentials.get(API_KEY_FIELD, "").trim(); },
  build(ctx: any) {
    const s = settings(), base = baseUrlOf(ctx.credentials), apiKey = apiKeyOf(ctx.credentials), headers = extraHeaders(s), timeoutMs = int(s, "request_timeout_seconds", 600) * 1000, model = ctx.model;
    const catalog = matchingCache(catalogKey(base, scopeOf(s)))?.models ?? [], entry = catalog.find((m) => m.id === model);
    const costModelId = (entry && registryTarget(entry)) || `${PROVIDER_ID}:${model}`;
    if (wireOf(model, s, catalog) === "anthropic") return { base: "anthropic" as const, options: { apiKey, baseUrl: base, useApiKeyHeader: true, headers, timeoutMs }, costModelId };
    const opts = { baseUrl: base, apiKey, model, headers, timeoutMs };
    return { base: "http" as const, costModelId, request: (call: ModelCall) => buildRequest(call, opts), streamParser: () => { const state = newToolCallState(); return { event: (data: any) => parseStreamEvent(data, state) }; }, parseResponse: (data: any) => parseResponse(data), onError(err: HttpErrorInfo) { const mapped = mapError(err, model); log.debug(`omniroute: ${err.status} on ${err.url} (${mapped.kind})`); throw new HttpError(err.status, mapped.message, { body: err.body, headers: err.headers }); } };
  },
  async discoverModels(credentials?: CredStore) {
    const s = settings();
    try { return (await refreshCatalog(s, credentials)).map((m) => m.id); } catch (e) {
      log.warn(`omniroute: listing models failed (${(e as Error)?.message ?? e})`);
      throw e;
    }
  },
  async getUsage(credentials?: CredStore) {
    const body = await gateway({ path: "/api/usage/om-usage?format=json", allowRefusal: true, credentials }), refusal = usageRefusal(body);
    if (refusal) throw new ValueError(`OmniRoute usage is not available: ${refusal} Turn on 'allowUsageCommand' for this key in the OmniRoute dashboard.`);
    return parseUsage(body);
  },
};
const money = (n: number | undefined): string => (n === undefined ? "—" : n === 0 ? "free" : `$${n < 1 ? n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "") : n.toFixed(2)}`);
const tokens = (n: number | undefined): string => (n === undefined ? "—" : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
function modelTable(models: ModelEntry[], s: Settings, contexts: Record<string, number> = {}): string {
  const rows = models.map((m) => { const p = perMillion(m.pricing), ctx = m.context_length ?? contexts[m.id]; return [m.id, m.owned_by ?? "—", tokens(ctx), money(p?.input), money(p?.output), wireOf(m.id, s, [m])]; });
  const head = ["model", "owner", "context", "$/1M in", "$/1M out", "wire"], width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length))), line = (cells: string[]) => cells.map((c, i) => c.padEnd(width[i])).join("  ").trimEnd();
  return [line(head), line(width.map((w) => "-".repeat(w))), ...rows.map(line)].join("\n");
}
const omniroute_models = defineTool<{ q?: string; capability?: string[]; min_context?: number; kind?: string; owned_by?: string; limit?: number; refresh?: boolean }>({
  name: "omniroute_models", description: "List the models this OmniRoute key can reach, with their owner, context window, price per 1M tokens and the wire format the plugin uses. Filter to find a model that fits a task; use the id as `omniroute:<id>` when naming a model.", readOnly: true,
  input: { type: "object", properties: { q: { type: "string", description: "Case-insensitive match on the model id or name, e.g. 'sonnet'." }, capability: { type: "array", items: { type: "string", enum: CAPABILITIES }, description: "Every listed capability must be supported: attachment, reasoning, structured_output, temperature, thinking, tool_calling, vision." }, min_context: { type: "number", description: "Smallest acceptable context window, in tokens." }, kind: { type: "string", enum: KINDS, description: "Catalog surface; chat models are what agents run on." }, owned_by: { type: "string", description: "Keep only this owner, e.g. 'claude', 'openai', 'combo'." }, limit: { type: "number", description: "Most rows to return (default 50, at most 200)." }, refresh: { type: "boolean", description: "Fetch the catalog again instead of using the cached copy." } } },
  async run(args) {
    const s = settings();
    try {
      const cache = matchingCache(savedCatalogKey(s));
      let models = args.refresh || !cache?.models.length ? await refreshCatalog(s) : cache.models;
      const q = (args.q ?? "").toLowerCase();
      if (q) models = models.filter((m) => m.id.toLowerCase().includes(q) || (m.name ?? "").toLowerCase().includes(q));
      if (args.owned_by) models = models.filter((m) => (m.owned_by ?? "").toLowerCase() === args.owned_by!.toLowerCase());
      if (args.kind) models = models.filter((m) => (m.type ?? "chat").toLowerCase() === args.kind!.toLowerCase());
      let contexts: Record<string, number> = {}; const caps = (args.capability ?? []).filter((c) => CAPABILITIES.includes(c));
      if (caps.length || args.min_context) {
        const query = catalogQuery({ ...scopeOf(s), capabilities: caps, minContext: args.min_context }), narrowed = new Set(parseCatalog(await gateway({ path: `/v1/models?${query}` })).map((m) => m.id));
        models = models.filter((m) => narrowed.has(m.id)); if (args.min_context) contexts = Object.fromEntries(models.map((m) => [m.id, args.min_context!]));
      }
      const limit = Math.min(Math.max(Math.floor(args.limit ?? 50), 1), 200), shown = models.slice(0, limit);
      if (!shown.length) return "No model matches. Try fewer filters, or `refresh: true` if the catalog is stale.";
      const more = models.length > shown.length ? `\n\n${models.length - shown.length} more match; raise \`limit\` to see them.` : "";
      return `${modelTable(shown, s, contexts)}\n\nUse one as \`omniroute:<model>\`.${more}`;
    } catch (e) { return callError(e); }
  },
});
const omniroute_search = defineTool<{ query: string; max_results?: number; search_type?: string; provider?: string; model?: string }>({
  name: "omniroute_search", description: "Search the web through OmniRoute's own search providers (Tavily, Brave, Exa, Serper, DuckDuckGo…). Independent of the chat model and costs no model tokens. Use it to look something up rather than asking a model to recall it.", readOnly: true,
  input: { type: "object", properties: { query: { type: "string", description: "What to search for (at most 500 characters)." }, max_results: { type: "number", description: "How many results to return (1–100, default 5)." }, search_type: { type: "string", enum: ["web", "news", "x", "finance"], description: "Which corpus to search; default 'web'." }, provider: { type: "string", description: "A specific search provider id, e.g. 'tavily-search'. Leave it out to let OmniRoute pick the cheapest configured one." }, model: { type: "string", description: "A saved OmniRoute combo name to route the search through. Cannot be used together with `provider`." } }, required: ["query"] },
  async run(args) {
    const query = (args.query ?? "").trim();
    if (!query) return "Error: the search query is empty.";
    if (args.provider && args.model) return "Error: give `provider` or `model`, not both — OmniRoute rejects a request carrying both.";
    try {
      const body = await gateway({ path: "/v1/search", method: "POST", timeout: 90_000, json: { query: query.slice(0, 500), max_results: Math.min(Math.max(Math.floor(args.max_results ?? 5), 1), 100), ...(args.search_type ? { search_type: args.search_type } : {}), ...(args.provider ? { provider: args.provider } : {}), ...(args.model ? { model: args.model } : {}) } });
      const results = Array.isArray(body?.results) ? body.results : Array.isArray(body?.data) ? body.data : [];
      if (!results.length) return `No results for ${JSON.stringify(query)}.`;
      const lines = results.map((r: any, i: number) => { const title = r?.title ?? r?.name ?? "(untitled)", url = r?.url ?? r?.link ?? "", snippet = (r?.snippet ?? r?.content ?? r?.description ?? "").toString().replace(/\s+/g, " ").trim(); return `${i + 1}. ${title}\n   ${url}${snippet ? `\n   ${snippet.slice(0, 400)}` : ""}`; });
      return `${lines.join("\n")}${body?.provider ? `\n\n(via ${body.provider})` : ""}`;
    } catch (e) { return callError(e); }
  },
});
const omniroute_fetch = defineTool<{ url: string; format?: string }>({
  name: "omniroute_fetch", description: "Read a web page through OmniRoute's extraction providers (Firecrawl, Jina Reader, Tavily Extract…), as Markdown or text. Use it when a page needs rendering or cleaning that a plain fetch would not do.", readOnly: true,
  input: { type: "object", properties: { url: { type: "string", description: "The page to read." }, format: { type: "string", enum: ["markdown", "text", "html"], description: "Output format; default 'markdown'. Some providers return Markdown only." } }, required: ["url"] },
  async run(args) {
    const url = (args.url ?? "").trim();
    if (!/^https?:\/\//i.test(url)) return "Error: give an http(s) URL to read.";
    try {
      const body = await gateway({ path: "/v1/web/fetch", method: "POST", json: { url, format: args.format ?? "markdown" }, timeout: 120_000 }), content = body?.content ?? body?.markdown ?? body?.text ?? body?.data?.content ?? "";
      if (typeof content !== "string" || !content.trim()) return `The page was fetched but carried no readable content: ${url}`;
      const title = body?.title ?? body?.metadata?.title;
      return `${title ? `# ${title}\n\n` : ""}${content}`;
    } catch (e) { return callError(e); }
  },
});
const omniroute_usage = defineTool({
  name: "omniroute_usage", description: "This OmniRoute key's own spend and its providers' remaining quotas. Needs 'allowUsageCommand' on the key in the OmniRoute dashboard.", readOnly: true, input: { type: "object", properties: {} },
  async run() {
    try {
      const body = await gateway({ path: "/api/usage/om-usage?format=json", allowRefusal: true }), refusal = usageRefusal(body);
      if (refusal) return `Error: ${refusal} Turn on 'allowUsageCommand' for this key in the OmniRoute dashboard (API Keys).`;
      const report = parseUsage(body); if (!report.limits.length) return "OmniRoute reports no usage or quota for this key yet.";
      return report.limits.map((l) => { const windows = [l.primary, l.secondary].filter(Boolean).map((w) => `${Math.round(w!.used_percent)}% used${w!.window_minutes ? ` (${w!.window_minutes >= 1440 ? `${w!.window_minutes / 1440}d` : `${w!.window_minutes / 60}h`} window)` : ""}`).join(", "), spend = l.spend?.amount !== undefined ? ` · $${Number(l.spend.amount).toFixed(2)} spent` : ""; return `- ${l.limit_name}${l.plan_type ? ` (${l.plan_type})` : ""}: ${windows}${spend}`; }).join("\n");
    } catch (e) { return callError(e); }
  },
});
const omniroute_sync_registry = defineTool<{ only_unmapped?: boolean; probe_context?: boolean; limit?: number }>({
  name: "omniroute_sync_registry", description: "Build model_registry.yaml text from OmniRoute's catalog — prices per 1M tokens and context windows — for models OpenAgentd does not already know. Returns the YAML; merge it into ~/.config/openagentd/model_registry.yaml yourself (the plugin cannot write there).", readOnly: true,
  input: { type: "object", properties: { only_unmapped: { type: "boolean", description: "Only models that borrow no metadata from a known provider (combos, custom nodes). Default true." }, probe_context: { type: "boolean", description: "Also learn context windows, with about a dozen extra catalog queries. Default false." }, limit: { type: "number", description: "Most entries to emit (default 200)." } } },
  async run(args) {
    const s = settings();
    try {
      const cached = matchingCache(savedCatalogKey(s))?.models, all = cached?.length ? cached : await refreshCatalog(s), chosen = (args.only_unmapped ?? true) ? unmappedModels(all) : all, limited = chosen.slice(0, Math.min(Math.max(Math.floor(args.limit ?? 200), 1), 1000));
      if (!limited.length) return "Nothing to add: every model in the catalog already resolves to metadata OpenAgentd knows.";
      const contexts = args.probe_context ? await probeContexts(limited.map((m) => m.id), s) : {}, yaml = overlayYaml(overlayEntries(limited, contexts));
      if (!yaml) return `None of the ${limited.length} models carry a price${args.probe_context ? " or a context window" : ""}, so there is nothing to write.`;
      return [`Merge these ${yaml.split("\n").filter((l) => l.endsWith('":')).length} entries into ~/.config/openagentd/model_registry.yaml (keep the entries already there):`, "", "```yaml", yaml.trimEnd(), "```", "", args.probe_context ? "" : "Context windows were not probed; pass `probe_context: true` to learn them too."].filter(Boolean).join("\n");
    } catch (e) { return callError(e); }
  },
});
export default {
  provider, tools: [omniroute_models, omniroute_search, omniroute_fetch, omniroute_usage, omniroute_sync_registry],
  hooks: { "turn.context"() { const s = settings(), key = savedCatalogKey(s); if (isStale(matchingCache(key), int(s, "catalog_refresh_hours", 12), Date.now())) refreshInBackground(s, key); return null; } },
} satisfies Plugin;
