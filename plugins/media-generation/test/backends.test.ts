// The provider backends against a fake `fetch`: the requests they send and
// how they read each provider's answer. Run with `bun test`.

import { describe, expect, test } from "bun:test";
import {
  codexImageFromSse,
  DEFAULT_ENDPOINTS,
  generateImage,
  generateVideo,
  MediaError,
  parseModel,
  type Credential,
  type Deps,
  type FetchInit,
  type FetchResponse,
} from "../dev.openagentd/backends.ts";

type Call = { url: string; init: FetchInit };
type Reply = { status?: number; body?: string; base64?: string };

const b64 = (s: string) => Buffer.from(s, "binary").toString("base64");

/** Deps whose fetch answers from `replies` in order, recording each call. */
function fake(replies: Reply[], creds: Record<string, Credential> = { openai: { apiKey: "sk-o" }, googlegenai: { apiKey: "g-k" }, codex: { accessToken: "tok", accountId: "acc" } }) {
  const calls: Call[] = [];
  const deps: Deps = {
    async fetch(url, init = {}) {
      calls.push({ url, init });
      const r = replies.shift();
      if (!r) throw new Error(`unexpected request to ${url}`);
      const res: FetchResponse = {
        status: r.status ?? 200,
        text: async () => r.body ?? Buffer.from(r.base64 ?? "", "base64").toString("utf8"),
        base64: async () => r.base64 ?? b64(r.body ?? ""),
      };
      return res;
    },
    sleep: async () => {},
    async credential(p) {
      const c = creds[p];
      if (!c) throw new Error(`no API key is saved for ${p}.`);
      return c;
    },
    endpoints: DEFAULT_ENDPOINTS,
    veoPollMs: 0,
  };
  return { deps, calls };
}

const img = { name: "in.png", mime: "image/png", base64: "AP8=" };

describe("parseModel", () => {
  test("splits provider:name and checks the provider", () => {
    expect(parseModel(" openai : gpt-image-1 ", "image")).toEqual({ provider: "openai", model: "gpt-image-1" });
    expect(() => parseModel("gpt-image-1", "image")).toThrow(/not configured/);
    expect(() => parseModel("openai:sora", "video")).toThrow("provider 'openai' is not supported for video generation. Supported providers: googlegenai.");
    expect(() => parseModel("acme:x", "image")).toThrow(/Supported providers: openai, codex, googlegenai/);
  });
});

describe("OpenAI images", () => {
  test("generate posts JSON with the key and returns b64_json", async () => {
    const { deps, calls } = fake([{ body: JSON.stringify({ data: [{ b64_json: "UE5H" }] }) }]);
    const out = await generateImage(deps, "openai:gpt-image-1", "a cat", [], { size: "1024x1024", quality: "high", aspect_ratio: "1:1" });
    expect(out).toBe("UE5H");
    expect(calls[0].url).toBe("https://api.openai.com/v1/images/generations");
    expect(calls[0].init.headers).toEqual({ Authorization: "Bearer sk-o" });
    expect(calls[0].init.json).toEqual({ model: "gpt-image-1", prompt: "a cat", n: 1, size: "1024x1024", quality: "high" });
  });

  test("edit sends multipart fields and image[] files", async () => {
    const { deps, calls } = fake([{ body: JSON.stringify({ data: [{ b64_json: "RUQ=" }] }) }]);
    await generateImage(deps, "openai:gpt-image-1", "make it blue", [img], { output_format: "webp" });
    expect(calls[0].url).toBe("https://api.openai.com/v1/images/edits");
    expect(calls[0].init.multipart).toEqual([
      { name: "model", value: "gpt-image-1" },
      { name: "prompt", value: "make it blue" },
      { name: "n", value: "1" },
      { name: "output_format", value: "webp" },
      { name: "image[]", filename: "in.png", contentType: "image/png", base64: "AP8=" },
    ]);
  });

  test("an API error and a missing key are reported", async () => {
    const { deps } = fake([{ status: 401, body: "bad key" }]);
    await expect(generateImage(deps, "openai:gpt-image-1", "x", [], {})).rejects.toThrow("OpenAI Images API returned 401: bad key");
    const none = fake([], {});
    await expect(generateImage(none.deps, "openai:gpt-image-1", "x", [], {})).rejects.toThrow("no API key is saved for openai.");
  });
});

describe("Codex images", () => {
  const sse = [
    "event: response.created\ndata: {}\n",
    'event: response.output_item.done\ndata: {"item":{"type":"image_generation_call","result":"Q09ERVg="}}\n',
    "",
  ].join("\n");

  test("streams the request with the sign-in and reads the image event", async () => {
    const { deps, calls } = fake([{ body: sse }]);
    const out = await generateImage(deps, "codex:gpt-5.4", "a fox", [img], { size: "1536x1024" });
    expect(out).toBe("Q09ERVg=");
    expect(calls[0].url).toBe(DEFAULT_ENDPOINTS.codex);
    const h = calls[0].init.headers!;
    expect(h.authorization).toBe("Bearer tok");
    expect(h["chatgpt-account-id"]).toBe("acc");
    const body = calls[0].init.json as any;
    expect(body.model).toBe("gpt-5.4");
    expect(body.stream).toBe(true);
    expect(body.tools).toEqual([{ type: "image_generation", output_format: "png", size: "1536x1024" }]);
    expect(body.input[0].content[1]).toEqual({ type: "input_image", image_url: "data:image/png;base64,AP8=", detail: "high" });
    expect(body.input[0].content.at(-1)).toEqual({ type: "input_text", text: "a fox" });
  });

  test("CRLF streams parse, and a stream without an image is an error", async () => {
    expect(codexImageFromSse(sse.replace(/\n/g, "\r\n"))).toBe("Q09ERVg=");
    const { deps } = fake([{ body: "event: response.completed\ndata: {}\n\n" }]);
    await expect(generateImage(deps, "codex:gpt-5.4", "x", [], {})).rejects.toThrow(/Codex did not return an image/);
  });

  test("without a sign-in the credential error reaches the model", async () => {
    const { deps } = fake([], { codex: { apiKey: "" } as any });
    await expect(generateImage(deps, "codex:gpt-5.4", "x", [], {})).rejects.toThrow(/not signed in/);
  });
});

describe("Gemini images", () => {
  test("generate and edit send generationConfig and inline images", async () => {
    const answer = JSON.stringify({ candidates: [{ content: { parts: [{ text: "here" }, { inlineData: { mimeType: "image/png", data: "R0VN" } }] } }] });
    const { deps, calls } = fake([{ body: answer }]);
    const out = await generateImage(deps, "googlegenai:gemini-3.1-flash-image-preview", "a tree", [img], { aspect_ratio: "16:9", image_size: "2K", size: "1024x1024" });
    expect(out).toBe("R0VN");
    expect(calls[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image-preview:generateContent");
    expect(calls[0].init.headers).toEqual({ "x-goog-api-key": "g-k" });
    expect(calls[0].init.json).toEqual({
      contents: [{ parts: [{ text: "a tree" }, { inline_data: { mime_type: "image/png", data: "AP8=" } }] }],
      generationConfig: { responseModalities: ["TEXT", "IMAGE"], imageConfig: { aspectRatio: "16:9", imageSize: "2K" } },
    });
  });

  test("a text-only answer is an error", async () => {
    const { deps } = fake([{ body: JSON.stringify({ candidates: [{ content: { parts: [{ text: "no" }] } }] }) }]);
    await expect(generateImage(deps, "googlegenai:m", "x", [], {})).rejects.toThrow("Gemini response had no image part.");
  });
});

describe("Veo video", () => {
  const opDone = (uri: string) => JSON.stringify({ done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri } }] } } });
  const uri = "https://generativelanguage.googleapis.com/v1beta/files/abc:download?alt=media";

  test("starts, polls until done, and downloads the clip as bytes", async () => {
    const mp4 = b64("\u0000\u00ffMP4");
    const { deps, calls } = fake([{ body: JSON.stringify({ name: "models/veo/operations/op1" }) }, { body: JSON.stringify({ done: false }) }, { body: opDone(uri) }, { base64: mp4 }]);
    const out = await generateVideo(deps, "googlegenai:veo-3.1-generate-preview", "waves", { firstFrame: img }, { aspect_ratio: "16:9", duration_seconds: "8" });
    expect(out).toEqual({ base64: mp4, uri });
    expect(calls[0].url).toBe("https://generativelanguage.googleapis.com/v1beta/models/veo-3.1-generate-preview:predictLongRunning");
    expect(calls[0].init.json).toEqual({
      instances: [{ prompt: "waves", image: { bytesBase64Encoded: "AP8=", mimeType: "image/png" } }],
      parameters: { aspectRatio: "16:9", durationSeconds: 8 },
    });
    expect(calls[1].url).toBe("https://generativelanguage.googleapis.com/v1beta/models/veo/operations/op1");
    expect(calls[3].url).toBe(uri);
    expect(calls[3].init.binary).toBe(true);
  });

  test("invalid input combinations are refused before any request", async () => {
    const { deps, calls } = fake([]);
    const run = (inp: any, opts: any = {}) => generateVideo(deps, "googlegenai:veo", "x", inp, opts);
    await expect(run({ lastFrame: img })).rejects.toThrow("`last_frame` requires `first_frame`");
    await expect(run({ referenceImages: [img, img, img, img] })).rejects.toThrow("up to 3 entries (4 provided)");
    await expect(run({ firstFrame: img, lastFrame: img, referenceImages: [img] })).rejects.toThrow("mutually exclusive on Veo");
    await expect(run({ extendVideo: "https://evil.example/v.mp4" })).rejects.toThrow("must be a Files API URI");
    await expect(run({ extendVideo: uri }, { resolution: "1080p" })).rejects.toThrow("only supports 720p");
    expect(calls).toHaveLength(0);
  });

  test("a failed operation reports its message", async () => {
    const { deps } = fake([{ body: JSON.stringify({ name: "op" }) }, { body: JSON.stringify({ done: true, error: { message: "quota" } }) }]);
    await expect(generateVideo(deps, "googlegenai:veo", "x", {}, {})).rejects.toThrow("Veo operation failed: quota");
  });

  test("an operation that never finishes times out", async () => {
    const replies: Reply[] = [{ body: JSON.stringify({ name: "op" }) }];
    for (let i = 0; i < 50; i++) replies.push({ body: JSON.stringify({ done: false }) });
    const { deps } = fake(replies);
    deps.veoMaxWaitMs = 0;
    await expect(generateVideo(deps, "googlegenai:veo", "x", {}, {})).rejects.toThrow("did not complete within 0s");
  });

  test("errors are MediaError", async () => {
    const { deps } = fake([]);
    await expect(generateVideo(deps, "nope", "x", {}, {})).rejects.toBeInstanceOf(MediaError);
  });
});
