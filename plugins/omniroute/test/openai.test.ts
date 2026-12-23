import { describe, expect, test } from "bun:test";
import { buildRequest, contentOf, convertKwargs, convertMessages, convertUsage, errorMessage, mapError, parseResponse, parseStreamEvent } from "../dev.openagentd/openai.ts";
const opts = { baseUrl: "http://localhost:20128", apiKey: "om-key", model: "glm/glm-5.2" };
const call = (over: Record<string, any> = {}) => ({ messages: [{ role: "user", content: "hi" }], tools: null, kwargs: {}, stream: false, ...over });
describe("buildRequest", () => {
  test("posts to the gateway with the key and the model", () => {
    const req = buildRequest(call(), opts);
    expect(req.url).toBe("http://localhost:20128/v1/chat/completions"); expect(req.method).toBe("POST");
    expect(req.headers).toEqual({ Authorization: "Bearer om-key", "Content-Type": "application/json" });
    expect(req.body).toEqual({ model: "glm/glm-5.2", messages: [{ role: "user", content: "hi" }], stream: false });
  });
  test("streaming asks for usage in the final chunk", () => { expect(buildRequest(call({ stream: true }), opts).body.stream_options).toEqual({ include_usage: true }); });
  test("tools are sent only when there are any", () => {
    const tools = [{ type: "function", function: { name: "read", parameters: {} } }]; expect(buildRequest(call({ tools }), opts).body.tools).toEqual(tools); expect(buildRequest(call({ tools: [] }), opts).body.tools).toBeUndefined();
  });
  test("extra headers ride along, for account pinning", () => { expect(buildRequest(call(), { ...opts, headers: { "x-omniroute-connection": "conn-1" } }).headers?.["x-omniroute-connection"]).toBe("conn-1"); });
});
describe("convertKwargs", () => {
  test("thinking_level becomes reasoning_effort", () => { expect(convertKwargs({ thinking_level: "high" })).toEqual({ reasoning_effort: "high" }); expect(convertKwargs({ thinking_level: "none" })).toEqual({}); });
  test("ordinary kwargs pass through and body-owned ones do not", () => { expect(convertKwargs({ temperature: 0.2, max_tokens: 100, model: "x", messages: [], stream: true, prompt_cache_key: "k", nothing: null })).toEqual({ temperature: 0.2, max_tokens: 100 }); });
});
describe("convertMessages", () => {
  test("a tool result keeps its call id", () => { expect(convertMessages([{ role: "tool", content: "42", tool_call_id: "call_1" }])).toEqual([{ role: "tool", tool_call_id: "call_1", content: "42" }]); });
  test("an assistant turn keeps its tool calls", () => {
    const msg = { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function" as const, function: { name: "read", arguments: '{"path":"a"}' } }] };
    expect(convertMessages([msg])).toEqual([{ role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "read", arguments: '{"path":"a"}' } }] }]);
  });
  test("images become image_url parts, inline data as a data: URL", () => {
    expect(contentOf({ role: "user", content: "look", parts: [{ type: "image_url", url: "https://e.test/a.png", detail: "high" }] })).toEqual([{ type: "text", text: "look" }, { type: "image_url", image_url: { url: "https://e.test/a.png", detail: "high" } }]);
    expect(contentOf({ role: "user", content: "", parts: [{ type: "image_data", data: "AP8=", media_type: "image/png" }] })).toEqual([{ type: "image_url", image_url: { url: "data:image/png;base64,AP8=" } }]);
  });
  test("a message with no images keeps its plain string content", () => { expect(contentOf({ role: "user", content: "hi", parts: [] })).toBe("hi"); expect(contentOf({ role: "user", content: null })).toBeNull(); });
});
describe("the stream", () => {
  test("content, reasoning and finish_reason are folded", () => {
    expect(parseStreamEvent({ choices: [{ delta: { role: "assistant", content: "he" } }] })).toEqual({ delta: { role: "assistant", content: "he" } }); expect(parseStreamEvent({ choices: [{ delta: { reasoning_content: "think" } }] })).toEqual({ delta: { reasoning_content: "think" } }); expect(parseStreamEvent({ choices: [{ delta: { reasoning: "think" } }] })).toEqual({ delta: { reasoning_content: "think" } }); expect(parseStreamEvent({ choices: [{ delta: {}, finish_reason: "stop" }] })).toEqual({ finishReason: "stop" });
  });
  test("tool-call fragments keep their index even when the upstream omits it", () => {
    expect(parseStreamEvent({ choices: [{ delta: { tool_calls: [{ id: "c1", function: { name: "read" } }] } }] })).toEqual({ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "read" } }] } });
    expect(parseStreamEvent({ choices: [{ delta: { tool_calls: [{ index: 1, function: { arguments: '{"p"' } }] } }] })).toEqual({ delta: { tool_calls: [{ index: 1, function: { arguments: '{"p"' } }] } });
  });
  test("the usage-only final chunk is an event of its own", () => { expect(parseStreamEvent({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } })).toEqual({ usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }); });
  test("empty frames and junk are skipped, not turned into blank deltas", () => { for (const frame of [null, "x", {}, { choices: [{ delta: { content: "" } }] }]) expect(parseStreamEvent(frame)).toBeNull(); });
});
describe("parseResponse", () => {
  test("reads content, reasoning, tool calls and usage", () => {
    const { message, usage } = parseResponse({ choices: [{ message: { role: "assistant", content: "done", reasoning_content: "why", tool_calls: [{ id: "c1", function: { name: "read", arguments: "{}" } }] } }], usage: { prompt_tokens: 4, completion_tokens: 6, total_tokens: 10, prompt_tokens_details: { cached_tokens: 2 }, completion_tokens_details: { reasoning_tokens: 3 } } });
    expect(message).toEqual({ role: "assistant", content: "done", reasoning_content: "why", tool_calls: [{ id: "c1", type: "function", function: { name: "read", arguments: "{}" } }] }); expect(usage).toEqual({ prompt_tokens: 4, completion_tokens: 6, total_tokens: 10, cached_tokens: 2, thoughts_tokens: 3 });
  });
  test("a tool call with no id or an object of arguments is still usable", () => { expect(parseResponse({ choices: [{ message: { tool_calls: [{ function: { name: "read", arguments: { path: "a" } } }] } }] }).message.tool_calls).toEqual([{ id: "call_0", type: "function", function: { name: "read", arguments: '{"path":"a"}' } }]); });
  test("an empty body is an empty assistant turn, not a throw", () => { expect(parseResponse({}).message).toEqual({ role: "assistant", content: null }); });
  test("the Anthropic token spelling is understood too", () => { expect(convertUsage({ input_tokens: 3, output_tokens: 4 })).toEqual({ prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 }); expect(convertUsage(null)).toBeNull(); });
});
describe("mapError", () => {
  const err = (status: number, body = "", headers: [string, string][] = []) => ({ status, url: "u", headers, body, stream: false });
  test("the error envelope is unwrapped for the message", () => {
    expect(errorMessage(JSON.stringify({ error: { code: "AUTH_002", message: "Invalid API key" } }))).toBe("Invalid API key (AUTH_002)"); expect(errorMessage(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "Invalid API key" } }))).toBe("Invalid API key"); expect(errorMessage("plain text")).toBe("plain text");
  });
  test("401 names the key and where to fix it", () => {
    const m = mapError(err(401, JSON.stringify({ error: { message: "Invalid API key" } })), "glm/glm-5.2"); expect(m.kind).toBe("auth"); expect(m.message).toContain("Invalid API key"); expect(m.message).toContain("Settings → Models → OmniRoute");
  });
  test("404 names the model and points at the catalog tool", () => {
    const m = mapError(err(404, JSON.stringify({ error: { code: "model_not_found" } })), "glm/nope"); expect(m.kind).toBe("not_found"); expect(m.message).toContain("'glm/nope'"); expect(m.message).toContain("omniroute_models");
  });
  test("429 carries Retry-After when the gateway sends one", () => {
    expect(mapError(err(429, "", [["Retry-After", "30"]]), "m")).toEqual({ kind: "rate_limit", message: "OmniRoute is rate-limited.", retryAfterSeconds: 30 }); expect(mapError(err(429), "m").retryAfterSeconds).toBeUndefined();
  });
  test("503 explains the subscription-only case, and anything else keeps its status", () => {
    expect(mapError(err(503), "auto/subscription").message).toContain("no plan quota"); expect(mapError(err(500, "boom"), "m")).toEqual({ kind: "http", message: "OmniRoute returned 500: boom" });
  });
});
