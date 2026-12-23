import { describe, expect, test } from "bun:test";
import { parseCatalog, perMillion } from "../dev.openagentd/catalog.ts";
import { registryAliases } from "../dev.openagentd/registry.ts";
import { wireFor } from "../dev.openagentd/wire.ts";
import { parseStreamEvent } from "../dev.openagentd/openai.ts";
import { usageRefusal } from "../dev.openagentd/usage.ts";
import liveModels from "./fixtures/live-models.json";
const dir = `${import.meta.dir}/fixtures`;
describe("live /v1/models body", () => {
  const models = parseCatalog(liveModels);
  test("every entry parses, with its context window and price", () => {
    expect(models.map((m) => m.id)).toEqual(["cc/claude-mythos-5-2", "cc/claude-fable-5-2", "no-think/cc/claude-haiku-5-5", "gemini/gemini-flash-lite-latest", "openrouter/openai/text-embedding-3-small"]); expect(models[0].context_length).toBe(1_000_000); expect(perMillion(models[0].pricing)).toMatchObject({ input: 8, output: 40 });
  });
  test("wire formats follow the provider prefix", () => {
    expect(wireFor("cc/claude-fable-5-2", { catalog: models } as any)).toBe("anthropic"); expect(wireFor("no-think/cc/claude-haiku-5-5", { catalog: models } as any)).toBe("anthropic"); expect(wireFor("gemini/gemini-flash-lite-latest", { catalog: models } as any)).toBe("openai");
  });
  test("registry aliases strip synthetic prefixes", () => {
    const a = registryAliases(models); expect(a["omniroute:cc/claude-fable-5-2"]).toBe("anthropic:claude-fable-5-2"); expect(a["omniroute:no-think/cc/claude-haiku-5-5"]).toBe("anthropic:claude-haiku-5-5");
  });
});
test("a real streamed tool call folds into one call, a finish reason and usage", async () => {
  const lines = (await Bun.file(`${dir}/live-chat-tools.sse`).text()).split("\n").filter((l) => l.startsWith("data: ") && !l.includes("[DONE]"));
  const events = lines.map((l) => parseStreamEvent(JSON.parse(l.slice(6)))), call = events.flatMap((e) => e?.delta?.tool_calls ?? [])[0];
  expect(call.function.name).toBe("get_weather"); expect(JSON.parse(call.function.arguments)).toEqual({ city: "Paris" });
  const last = events[events.length - 1]!; expect(last.finishReason).toBe("tool_calls"); expect(last.usage).toMatchObject({ prompt_tokens: 50, completion_tokens: 110, thoughts_tokens: 94 });
});
test("the 403 usage refusal is recognised as a setting, not a bad key", () => { expect(usageRefusal({ allowed: false, error: { message: "Usage command is disabled for this API key." } })).toBe("Usage command is disabled for this API key."); });
