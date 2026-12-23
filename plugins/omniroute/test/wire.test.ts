import { describe, expect, test } from "bun:test";
import { parseCatalog } from "../dev.openagentd/catalog.ts";
import { parseOverrides, wireFor } from "../dev.openagentd/wire.ts";
describe("wireFor", () => {
  test.each([["cc/claude-sonnet-4-6", "anthropic"], ["claude/claude-opus-4-6", "anthropic"], ["claude-3-omniroute-no-thinking/claude/claude-opus-4-6", "anthropic"], ["codex/gpt-5.5", "openai"], ["glm/glm-5.2", "openai"], ["gemini/gemini-3-pro", "openai"], ["whoknows/some-model", "openai"]] as const)("%s → %s", (model, wire) => { expect(wireFor(model)).toBe(wire); });
  test("a bare id falls back to the catalog's owner", () => {
    const catalog = parseCatalog({ data: [{ id: "claude-sonnet-4-6", owned_by: "claude" }, { id: "gpt-5.5", owned_by: "openai" }] }); expect(wireFor("claude-sonnet-4-6", { catalog })).toBe("anthropic"); expect(wireFor("gpt-5.5", { catalog })).toBe("openai"); expect(wireFor("unknown-model", { catalog })).toBe("openai");
  });
  test("a combo id speaks OpenAI, since its target is only known at request time", () => { expect(wireFor("auto")).toBe("openai"); expect(wireFor("my-pool")).toBe("openai"); });
  test("a forced mode overrides the guess", () => { expect(wireFor("cc/sonnet", { mode: "openai" })).toBe("openai"); expect(wireFor("glm/glm-5.2", { mode: "anthropic" })).toBe("anthropic"); expect(wireFor("cc/sonnet", { mode: "auto" })).toBe("anthropic"); });
  test("an override beats everything, including a forced mode", () => {
    const overrides = parseOverrides(["cc/opus*=openai", "my-pool=anthropic"]); expect(wireFor("cc/opus-4-6", { overrides, mode: "anthropic" })).toBe("openai"); expect(wireFor("my-pool", { overrides })).toBe("anthropic"); expect(wireFor("cc/sonnet", { overrides })).toBe("anthropic");
  });
});
test("parseOverrides keeps well-formed entries only", () => { expect(parseOverrides(["cc/*=anthropic", " glm/* = openai ", "bad", "x=sideways", "=anthropic"])).toEqual([{ pattern: "cc/*", wire: "anthropic" }, { pattern: "glm/*", wire: "openai" }]); });
