import { matchesAny, type ModelEntry } from "./catalog.ts";
import { PROVIDER_ALIASES, splitModelId } from "./registry.ts";
export type Wire = "anthropic" | "openai";
export interface WireOverride { pattern: string; wire: Wire; }
export function parseOverrides(entries: string[]): WireOverride[] {
  const out: WireOverride[] = [];
  for (const raw of entries) {
    const [pattern, wire] = raw.split("=").map((s) => s.trim());
    if (pattern && (wire === "anthropic" || wire === "openai")) out.push({ pattern, wire });
  }
  return out;
}
export interface WireOptions { mode?: string; overrides?: WireOverride[]; catalog?: ModelEntry[]; }
const isAnthropic = (name: string): boolean => PROVIDER_ALIASES[name.toLowerCase()] === "anthropic";
export function wireFor(model: string, opts: WireOptions = {}): Wire {
  for (const o of opts.overrides ?? []) if (matchesAny(model, [o.pattern])) return o.wire;
  if (opts.mode === "anthropic" || opts.mode === "openai") return opts.mode;
  const { prefixes } = splitModelId(model);
  if (prefixes.some(isAnthropic)) return "anthropic";
  if (prefixes.length) return "openai";
  const owner = (opts.catalog ?? []).find((m) => m.id === model)?.owned_by ?? "";
  return owner && isAnthropic(owner) ? "anthropic" : "openai";
}
