export interface UsageWindow { used_percent: number; window_minutes?: number | null; resets_at?: number | null; }
export interface UsageLimit { limit_id?: string | null; limit_name?: string | null; primary?: UsageWindow | null; secondary?: UsageWindow | null; spend?: any; plan_type?: string | null; }
export interface UsageResponse { provider: string; limits: UsageLimit[]; }
const num = (v: unknown): number | undefined => { const n = Number(v); return Number.isFinite(n) ? n : undefined; };
export function isoToEpoch(iso: unknown): number | null {
  if (typeof iso !== "string" || !iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : null;
}
export function usedPercent(spent: unknown, limit: unknown): number | undefined {
  const s = num(spent), l = num(limit);
  return s === undefined || l === undefined || l <= 0 ? undefined : Math.min(100, Math.max(0, (s / l) * 100));
}
const WINDOW_MINUTES: Record<string, number> = { fiveHour: 300, five_hour: 300, session: 300, daily: 1440, day: 1440, weekly: 10080, week: 10080, monthly: 43200, month: 43200 };
export function quotaWindow(name: string, q: any): UsageWindow | null {
  if (!q || typeof q !== "object") return null;
  const rem = num(q.remainingPercent ?? q.remaining_percent);
  const used = num(q.usedPercent ?? q.used_percent) ?? (rem !== undefined ? 100 - rem : undefined);
  if (used === undefined) return null;
  const resets = isoToEpoch(q.resetsAtIso ?? q.resetAtIso ?? q.resets_at) ?? num(q.resetsAt) ?? null;
  return { used_percent: Math.min(100, Math.max(0, used)), window_minutes: WINDOW_MINUTES[name] ?? null, resets_at: resets };
}
export function connectionLimit(snapshot: any): UsageLimit | null {
  if (!snapshot || typeof snapshot !== "object") return null;
  const quotas = snapshot.quotas && typeof snapshot.quotas === "object" ? snapshot.quotas : {};
  const windows = Object.entries(quotas).map(([name, q]) => ({ name, w: quotaWindow(name, q) })).filter((x): x is { name: string; w: UsageWindow } => x.w !== null).sort((a, b) => (a.w.window_minutes ?? 0) - (b.w.window_minutes ?? 0));
  if (!windows.length) return null;
  const provider = typeof snapshot.provider === "string" ? snapshot.provider : "provider";
  return { limit_id: typeof snapshot.connectionId === "string" ? snapshot.connectionId : null, limit_name: provider, primary: windows[0].w, secondary: windows[1]?.w ?? null, ...(typeof snapshot.plan === "string" ? { plan_type: snapshot.plan } : {}) };
}
export function personalLimit(personal: any): UsageLimit | null {
  if (!personal || typeof personal !== "object") return null;
  const daily = usedPercent(personal.dailySpentUsd, personal.dailyLimitUsd), weekly = usedPercent(personal.weeklySpentUsd, personal.weeklyLimitUsd);
  const spent = num(personal.dailySpentUsd) ?? num(personal.weeklySpentUsd);
  if (daily === undefined && weekly === undefined && spent === undefined) return null;
  return { limit_id: "omniroute-key", limit_name: "API key spend",
    primary: daily === undefined ? null : { used_percent: daily, window_minutes: 1440, resets_at: isoToEpoch(personal.dailyResetAtIso) },
    secondary: weekly === undefined ? null : { used_percent: weekly, window_minutes: 10080, resets_at: isoToEpoch(personal.weeklyResetAtIso) },
    ...(spent === undefined ? {} : { spend: { amount: spent, currency: "USD" } }) };
}
export function usageRefusal(body: any): string | null {
  if (body && typeof body === "object" && body.allowed === false) {
    const message = body?.error?.message;
    return typeof message === "string" && message ? message : "the OmniRoute key may not read its own usage.";
  }
  return null;
}
export function parseUsage(body: any): UsageResponse {
  const limits: UsageLimit[] = [], personal = personalLimit(body?.personal);
  if (personal) limits.push(personal);
  const seen = new Set<string>();
  for (const s of [body?.provider, ...(Array.isArray(body?.providers) ? body.providers : [])]) {
    const limit = connectionLimit(s);
    if (!limit) continue;
    const key = `${limit.limit_id ?? ""}:${limit.limit_name ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    limits.push(limit);
  }
  return { provider: "omniroute", limits };
}
