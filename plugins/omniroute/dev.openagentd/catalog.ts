export interface Pricing { prompt?: string; completion?: string; input_cache_read?: string; input_cache_write?: string; input?: number; output?: number; cached?: number; cache_creation?: number; reasoning?: number; }
export interface ModelEntry { id: string; owned_by?: string; name?: string; type?: string; pricing?: Pricing; parent?: string; context_length?: number; }
export interface CachedCatalog { fetched_at: number; config_key: string; models: ModelEntry[]; }
export interface PerMillion { input?: number; output?: number; cache_read?: number; cache_write?: number; }
export interface Scope { allow?: string[]; deny?: string[]; kind?: string; capabilities?: string[]; minContext?: number; prefix?: string; }
export const CAPABILITIES = ["attachment", "reasoning", "structured_output", "temperature", "thinking", "tool_calling", "vision"];
export const KINDS = ["chat", "audio", "embedding", "image", "moderation", "music", "rerank", "video"];
export const PREFIXES = ["alias", "canonical", "dual"];
export const CONTEXT_PROBES = [8192, 16384, 32768, 65536, 131072, 200000, 262144, 400000, 524288, 1000000, 2000000];
export function normalizeBaseUrl(raw: unknown): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  return text ? text.replace(/\/+$/, "").replace(/\/v1$/i, "").replace(/\/+$/, "") : "";
}
export function globToRegExp(pattern: string): RegExp {
  const body = pattern.trim().replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${body}$`, "i");
}
export const matchesAny = (id: string, patterns: string[] | undefined): boolean => (patterns ?? []).some((p) => p.trim() !== "" && globToRegExp(p).test(id));
export function splitList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((v) => String(v).trim()).filter(Boolean);
  return typeof raw === "string" ? raw.split(/[,\n]/).map((s) => s.trim()).filter(Boolean) : [];
}
export function parseCatalog(body: unknown): ModelEntry[] {
  const rows = Array.isArray(body) ? body : Array.isArray((body as any)?.data) ? (body as any).data : Array.isArray((body as any)?.models) ? (body as any).models : [];
  const out: ModelEntry[] = [], seen = new Set<string>();
  for (const row of rows) {
    const id = typeof row === "string" ? row : typeof row?.id === "string" ? row.id.trim() : "";
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const r = typeof row === "string" ? {} : row, entry: ModelEntry = { id };
    if (typeof r.owned_by === "string") entry.owned_by = r.owned_by;
    if (typeof r.name === "string") entry.name = r.name;
    if (typeof r.type === "string") entry.type = r.type;
    if (typeof r.parent === "string") entry.parent = r.parent;
    const ctx = Number(r.context_length ?? r?.limits?.context_length);
    if (Number.isFinite(ctx) && ctx > 0) entry.context_length = Math.floor(ctx);
    if (r.pricing && typeof r.pricing === "object") entry.pricing = r.pricing as Pricing;
    out.push(entry);
  }
  return out;
}
export function scopeModels(models: ModelEntry[], scope: Scope): ModelEntry[] {
  const allow = (scope.allow ?? []).filter((p) => p.trim() !== "");
  return models.filter((m) => !matchesAny(m.id, scope.deny) && (allow.length === 0 || matchesAny(m.id, allow)));
}
export function catalogQuery(scope: Scope): string {
  const parts = [`prefix=${scope.prefix && PREFIXES.includes(scope.prefix) ? scope.prefix : "alias"}`];
  for (const c of scope.capabilities ?? []) if (CAPABILITIES.includes(c)) parts.push(`capability=${encodeURIComponent(c)}`);
  if (scope.kind && KINDS.includes(scope.kind)) parts.push(`kind=${encodeURIComponent(scope.kind)}`);
  if (Number.isFinite(scope.minContext) && (scope.minContext as number) > 0) parts.push(`min_context=${Math.floor(scope.minContext as number)}`);
  return parts.join("&");
}
const perToken = (v: unknown): number | undefined => { const n = typeof v === "string" || typeof v === "number" ? Number(v) : NaN; return Number.isFinite(n) && n >= 0 ? n * 1e6 : undefined; };
const perMillionField = (v: unknown): number | undefined => { const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN; return Number.isFinite(n) && n >= 0 ? n : undefined; };
export function perMillion(pricing: Pricing | undefined): PerMillion | undefined {
  if (!pricing || typeof pricing !== "object") return undefined;
  const out: PerMillion = { input: perMillionField(pricing.input) ?? perToken(pricing.prompt), output: perMillionField(pricing.output) ?? perToken(pricing.completion), cache_read: perMillionField(pricing.cached) ?? perToken(pricing.input_cache_read), cache_write: perMillionField(pricing.cache_creation) ?? perToken(pricing.input_cache_write) };
  for (const k of Object.keys(out) as (keyof PerMillion)[]) if (out[k] === undefined) delete out[k];
  return Object.keys(out).length ? out : undefined;
}
export function bucketContexts(passed: { threshold: number; ids: Iterable<string> }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { threshold, ids } of [...passed].sort((a, b) => a.threshold - b.threshold)) {
    if (!Number.isFinite(threshold) || threshold <= 0) continue;
    for (const id of ids) if (!out[id] || out[id] < threshold) out[id] = threshold;
  }
  return out;
}
export const cacheOf = (models: ModelEntry[], configKey: string, now: number): CachedCatalog => ({ fetched_at: Math.floor(now / 1000), config_key: configKey, models });
export function isStale(cache: CachedCatalog | null, hours: number, now: number): boolean {
  if (!cache) return true;
  return Number.isFinite(hours) && hours > 0 ? Math.floor(now / 1000) - cache.fetched_at > hours * 3600 : false;
}
export function parseCache(text: string | null): CachedCatalog | null {
  if (!text) return null;
  try {
    const v = JSON.parse(text), models = parseCatalog(v?.models);
    if (!models.length || typeof v?.config_key !== "string" || !v.config_key) return null;
    const at = Number(v?.fetched_at);
    return { fetched_at: Number.isFinite(at) ? at : 0, config_key: v.config_key, models };
  } catch { return null; }
}
