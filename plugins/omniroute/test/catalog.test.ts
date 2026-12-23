import { describe, expect, test } from "bun:test";
import { bucketContexts, cacheOf, catalogQuery, globToRegExp, isStale, matchesAny, normalizeBaseUrl, parseCache, parseCatalog, perMillion, scopeModels, splitList } from "../dev.openagentd/catalog.ts";
describe("normalizeBaseUrl", () => {
  test.each([
    ["http://localhost:20128", "http://localhost:20128"], ["http://localhost:20128/", "http://localhost:20128"],
    ["http://localhost:20128/v1", "http://localhost:20128"], ["http://localhost:20128/v1/", "http://localhost:20128"],
    ["  https://omni.example.com/v1  ", "https://omni.example.com"], ["https://omni.example.com/gateway", "https://omni.example.com/gateway"], ["http://192.0.2.10:20128/v1/", "http://192.0.2.10:20128"], ["", ""],
  ])("%s → %s", (input, expected) => { expect(normalizeBaseUrl(input)).toBe(expected); });
  test("a missing value is empty, not a crash", () => { expect(normalizeBaseUrl(undefined)).toBe(""); expect(normalizeBaseUrl(null)).toBe(""); });
});
describe("globs", () => {
  test("* and ? match within an id, and nothing else is a wildcard", () => {
    expect(globToRegExp("cc/*").test("cc/claude-sonnet-4-6")).toBe(true); expect(globToRegExp("cc/*").test("claude/claude-sonnet-4-6")).toBe(false);
    expect(globToRegExp("openai/gpt-?").test("openai/gpt-5")).toBe(true); expect(globToRegExp("openai/gpt-?").test("openai/gpt-55")).toBe(false);
    expect(globToRegExp("glm/glm-5.2").test("glm/glm-5x2")).toBe(false);
  });
  test("matching is case-insensitive and an empty list matches nothing", () => {
    expect(matchesAny("CC/Claude", ["cc/*"])).toBe(true); expect(matchesAny("cc/claude", [])).toBe(false); expect(matchesAny("cc/claude", undefined)).toBe(false); expect(matchesAny("cc/claude", ["  "])).toBe(false);
  });
});
test("splitList takes commas, newlines and arrays", () => {
  expect(splitList("cc/*, codex/* \n glm/*")).toEqual(["cc/*", "codex/*", "glm/*"]); expect(splitList(["a", " b "])).toEqual(["a", "b"]); expect(splitList("")).toEqual([]); expect(splitList(undefined)).toEqual([]);
});
describe("parseCatalog", () => {
  test("reads the OpenAI shape, keeping the fields the plugin uses", () => {
    const models = parseCatalog({ object: "list", data: [{ id: "cc/claude-sonnet-4-6", object: "model", owned_by: "claude", name: "Claude Sonnet 4.6", pricing: { input: 3, output: 15 } }, { id: "auto", object: "model", owned_by: "combo" }] });
    expect(models).toEqual([{ id: "cc/claude-sonnet-4-6", owned_by: "claude", name: "Claude Sonnet 4.6", pricing: { input: 3, output: 15 } }, { id: "auto", owned_by: "combo" }]);
  });
  test("a bare array, a {models:[]} body and plain strings all work", () => {
    expect(parseCatalog([{ id: "a" }]).map((m) => m.id)).toEqual(["a"]); expect(parseCatalog({ models: [{ id: "b" }] }).map((m) => m.id)).toEqual(["b"]); expect(parseCatalog(["c"]).map((m) => m.id)).toEqual(["c"]);
  });
  test("junk rows, blank ids and duplicates are dropped", () => { expect(parseCatalog({ data: [{ id: "a" }, { id: "a" }, { id: "  " }, { name: "no id" }, null, 42] }).map((m) => m.id)).toEqual(["a"]); });
  test("nothing usable is an empty list, not a throw", () => { for (const body of [null, undefined, 1, "x", {}, { data: "no" }]) expect(parseCatalog(body)).toEqual([]); });
  test("a context window is read when the row happens to carry one", () => {
    expect(parseCatalog({ data: [{ id: "a", context_length: 200000 }] })[0].context_length).toBe(200000); expect(parseCatalog({ data: [{ id: "b", limits: { context_length: 1000 } }] })[0].context_length).toBe(1000); expect(parseCatalog({ data: [{ id: "c", context_length: -5 }] })[0].context_length).toBeUndefined();
  });
});
describe("scopeModels", () => {
  const models = parseCatalog({ data: [{ id: "cc/sonnet" }, { id: "cc/opus" }, { id: "codex/gpt-5.5" }, { id: "glm/glm-5.2" }] });
  test("an empty allow list keeps everything", () => { expect(scopeModels(models, {}).map((m) => m.id)).toEqual(["cc/sonnet", "cc/opus", "codex/gpt-5.5", "glm/glm-5.2"]); });
  test("allow narrows, deny removes, and deny wins", () => {
    expect(scopeModels(models, { allow: ["cc/*", "codex/*"] }).map((m) => m.id)).toEqual(["cc/sonnet", "cc/opus", "codex/gpt-5.5"]); expect(scopeModels(models, { deny: ["cc/opus"] }).map((m) => m.id)).toEqual(["cc/sonnet", "codex/gpt-5.5", "glm/glm-5.2"]); expect(scopeModels(models, { allow: ["cc/*"], deny: ["cc/opus"] }).map((m) => m.id)).toEqual(["cc/sonnet"]);
  });
});
describe("catalogQuery", () => {
  test("asks for one id per model by default, not the server's doubled list", () => { expect(catalogQuery({})).toBe("prefix=alias"); });
  test("capabilities, kind and min_context are passed through", () => { expect(catalogQuery({ prefix: "canonical", capabilities: ["vision", "tool_calling"], kind: "chat", minContext: 200000 })).toBe("prefix=canonical&capability=vision&capability=tool_calling&kind=chat&min_context=200000"); });
  test("values the server would reject are dropped rather than sent", () => { expect(catalogQuery({ prefix: "nonsense", capabilities: ["telepathy"], kind: "spreadsheet", minContext: -1 })).toBe("prefix=alias"); });
});
describe("perMillion", () => {
  test("prefers the per-1M numbers", () => { expect(perMillion({ input: 5, output: 25, cached: 0.5, cache_creation: 6.25 })).toEqual({ input: 5, output: 25, cache_read: 0.5, cache_write: 6.25 }); });
  test("falls back to the per-token decimal strings", () => { expect(perMillion({ prompt: "0.000005", completion: "0.000025", input_cache_read: "0.0000005" })).toEqual({ input: 5, output: 25, cache_read: 0.5 }); });
  test("a free model keeps its zero, and an unpriced one is undefined", () => {
    expect(perMillion({ prompt: "0", completion: "0" })).toEqual({ input: 0, output: 0 }); expect(perMillion(undefined)).toBeUndefined(); expect(perMillion({})).toBeUndefined(); expect(perMillion({ input: Number.NaN } as any)).toBeUndefined();
  });
});
test("bucketContexts keeps the largest threshold a model passed", () => {
  expect(bucketContexts([{ threshold: 8192, ids: ["a", "b", "c"] }, { threshold: 200000, ids: ["a", "b"] }, { threshold: 1000000, ids: ["a"] }, { threshold: 0, ids: ["d"] }])).toEqual({ a: 1000000, b: 200000, c: 8192 });
});
describe("the cache", () => {
  const now = 1_700_000_000_000;
  test("round-trips through its stored text", () => {
    const cache = cacheOf(parseCatalog({ data: [{ id: "cc/sonnet", pricing: { input: 3 } }] }), "alias", now); expect(cache.fetched_at).toBe(1_700_000_000); expect(parseCache(JSON.stringify(cache))).toEqual(cache);
  });
  test("missing, empty or broken text reads as no cache", () => {
    expect(parseCache(null)).toBeNull(); expect(parseCache("")).toBeNull(); expect(parseCache("{oops")).toBeNull(); expect(parseCache(JSON.stringify({ fetched_at: 1, models: [] }))).toBeNull();
  });
  test("staleness follows the age, and 0 hours disables refreshing", () => {
    const cache = cacheOf(parseCatalog({ data: [{ id: "a" }] }), "alias", now); expect(isStale(cache, 12, now)).toBe(false); expect(isStale(cache, 12, now + 13 * 3600 * 1000)).toBe(true); expect(isStale(cache, 0, now + 100 * 3600 * 1000)).toBe(false); expect(isStale(null, 12, now)).toBe(true);
  });
});
