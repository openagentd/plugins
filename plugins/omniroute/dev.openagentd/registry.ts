import { type ModelEntry, type PerMillion, perMillion } from "./catalog.ts";
export const PROVIDER_ALIASES: Record<string, string> = {
  cc: "anthropic", claude: "anthropic", anthropic: "anthropic", "claude-code": "anthropic",
  oai: "openai", openai: "openai", codex: "openai", chatgpt: "openai",
  gemini: "googlegenai", google: "googlegenai", googleaistudio: "googlegenai", antigravity: "googlegenai", agy: "googlegenai", vertex: "vertexai", vertexai: "vertexai",
  glm: "zai", zai: "zai", zhipu: "zai", xai: "xai", grok: "xai", deepseek: "deepseek", openrouter: "openrouter", or: "openrouter", nvidia: "nvidia", nim: "nvidia",
  bedrock: "bedrock", cloudflare: "cf", cf: "cf", copilot: "copilot", github: "copilot", opencode: "opencode",
};
const SYNTHETIC_PREFIXES = ["claude-3-omniroute-no-thinking", "no-think", "omniroute"];
const NON_MODEL_OWNERS = ["combo", "omniroute"];
const EFFORT_SUFFIXES = ["-low", "-medium", "-high", "-minimal", "-max"];
export interface RegistryTarget { id: string; target: string; }
export function splitModelId(id: string): { prefixes: string[]; model: string } {
  const parts = id.split("/").filter((p) => p !== "");
  return parts.length < 2 ? { prefixes: [], model: parts[0] ?? id } : { prefixes: parts.slice(0, -1), model: parts[parts.length - 1] };
}
export function registryTarget(entry: ModelEntry): string | null {
  const owner = (entry.owned_by ?? "").toLowerCase();
  if (NON_MODEL_OWNERS.includes(owner)) return null;
  const { prefixes, model } = splitModelId(entry.id), usable = prefixes.filter((p) => !SYNTHETIC_PREFIXES.includes(p.toLowerCase()));
  const prefix = usable.length ? usable[usable.length - 1].toLowerCase() : owner, provider = PROVIDER_ALIASES[prefix];
  return provider && model ? `${provider}:${bareModel(model)}` : null;
}
export function bareModel(model: string): string {
  const lower = model.toLowerCase();
  for (const s of EFFORT_SUFFIXES) if (lower.endsWith(s) && lower.length > s.length) return model.slice(0, -s.length);
  return model;
}
export function registryAliases(models: ModelEntry[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of models) { const target = registryTarget(m); if (target) out[`omniroute:${m.id}`] = target; }
  return out;
}
export const unmappedModels = (models: ModelEntry[]): ModelEntry[] => models.filter((m) => registryTarget(m) === null);
export interface OverlayEntry { key: string; cost?: PerMillion; contextLength?: number; }
export function overlayEntries(models: ModelEntry[], contexts: Record<string, number> = {}): OverlayEntry[] {
  const out: OverlayEntry[] = [];
  for (const m of models) {
    const cost = perMillion(m.pricing), contextLength = m.context_length ?? contexts[m.id];
    if (cost || contextLength) out.push({ key: `omniroute:${m.id}`, ...(cost ? { cost } : {}), ...(contextLength ? { contextLength } : {}) });
  }
  return out;
}
const yamlKey = (key: string): string => `"${key.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
const yamlNumber = (n: number): string => !Number.isFinite(n) ? "0" : Number.isInteger(n) ? String(n) : n.toFixed(10).replace(/0+$/, "").replace(/\.$/, "");
export function overlayYaml(entries: OverlayEntry[]): string {
  const lines: string[] = [];
  for (const e of [...entries].sort((a, b) => a.key.localeCompare(b.key))) {
    lines.push(`${yamlKey(e.key.toLowerCase())}:`);
    if (e.contextLength) lines.push("  limits:", `    context_length: ${Math.floor(e.contextLength)}`);
    if (e.cost) {
      lines.push("  cost:");
      for (const k of ["input", "output", "cache_read", "cache_write"] as const) {
        const v = e.cost[k];
        if (v !== undefined) lines.push(`    ${k}: ${yamlNumber(v)}`);
      }
    }
  }
  return lines.length ? `${lines.join("\n")}\n` : "";
}
