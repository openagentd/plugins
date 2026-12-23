import { describe, expect, test } from "bun:test";
import { parseCatalog } from "../dev.openagentd/catalog.ts";
import { bareModel, overlayEntries, overlayYaml, registryAliases, registryTarget, splitModelId, unmappedModels } from "../dev.openagentd/registry.ts";
const entry = (id: string, rest: Record<string, unknown> = {}) => parseCatalog({ data: [{ id, ...rest }] })[0];
describe("splitModelId", () => {
  test.each([["cc/claude-sonnet-4-6", [["cc"], "claude-sonnet-4-6"]], ["claude-3-omniroute-no-thinking/claude/opus-4-6", [["claude-3-omniroute-no-thinking", "claude"], "opus-4-6"]], ["auto", [[], "auto"]]] as const)("%s", (id, [prefixes, model]) => { expect(splitModelId(id)).toEqual({ prefixes: [...prefixes], model }); });
});
test("bareModel drops the reasoning-effort suffix only", () => { expect(bareModel("gpt-5.5-high")).toBe("gpt-5.5"); expect(bareModel("gpt-5.5")).toBe("gpt-5.5"); expect(bareModel("-high")).toBe("-high"); });
describe("registryTarget", () => {
  test.each([["cc/claude-sonnet-4-6", "anthropic:claude-sonnet-4-6"], ["claude/claude-opus-4-6", "anthropic:claude-opus-4-6"], ["codex/gpt-5.5", "openai:gpt-5.5"], ["openai/gpt-5.5-high", "openai:gpt-5.5"], ["glm/glm-5.2", "zai:glm-5.2"], ["gemini/gemini-3-pro", "googlegenai:gemini-3-pro"], ["claude-3-omniroute-no-thinking/claude/claude-opus-4-6", "anthropic:claude-opus-4-6"]])("%s → %s", (id, target) => { expect(registryTarget(entry(id))).toBe(target); });
  test("combos, unknown providers and bare ids borrow nothing", () => {
    expect(registryTarget(entry("auto", { owned_by: "combo" }))).toBeNull(); expect(registryTarget(entry("my-pool", { owned_by: "combo" }))).toBeNull(); expect(registryTarget(entry("whoknows/some-model"))).toBeNull(); expect(registryTarget(entry("gpt-5.5"))).toBeNull();
  });
  test("owned_by stands in when the id carries no prefix", () => { expect(registryTarget(entry("gpt-5.5", { owned_by: "openai" }))).toBe("openai:gpt-5.5"); });
});
test("registryAliases maps only what it recognises", () => {
  const models = parseCatalog({ data: [{ id: "cc/sonnet" }, { id: "auto", owned_by: "combo" }, { id: "cheaperinference/nano-banana-pro" }] }); expect(registryAliases(models)).toEqual({ "omniroute:cc/sonnet": "anthropic:sonnet" }); expect(unmappedModels(models).map((m) => m.id)).toEqual(["auto", "cheaperinference/nano-banana-pro"]);
});
describe("the overlay", () => {
  test("an entry needs a price or a context window", () => {
    const models = parseCatalog({ data: [{ id: "a", pricing: { input: 1, output: 2 } }, { id: "b" }, { id: "c" }] }); expect(overlayEntries(models, { c: 200000 })).toEqual([{ key: "omniroute:a", cost: { input: 1, output: 2 } }, { key: "omniroute:c", contextLength: 200000 }]);
  });
  test("a row's own context window wins over a probe", () => { expect(overlayEntries(parseCatalog({ data: [{ id: "a", context_length: 1000 }] }), { a: 500 })[0].contextLength).toBe(1000); });
  test("the YAML quotes ids, lower-cases keys and writes plain decimals", () => {
    const yaml = overlayYaml([{ key: "omniroute:CC/Claude-Sonnet-4.6", cost: { input: 3, output: 15, cache_read: 0.0000003 }, contextLength: 200000 }, { key: "omniroute:free/model", cost: { input: 0, output: 0 } }]);
    expect(yaml).toBe(['"omniroute:cc/claude-sonnet-4.6":', "  limits:", "    context_length: 200000", "  cost:", "    input: 3", "    output: 15", "    cache_read: 0.0000003", '"omniroute:free/model":', "  cost:", "    input: 0", "    output: 0", ""].join("\n"));
  });
  test("nothing to say is empty text, not a stray newline", () => { expect(overlayYaml([])).toBe(""); });
});
