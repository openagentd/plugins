// Provider backends for image and video generation. Pure TypeScript with no
// `openagentd` import, so `bun test` can run it with a fake `fetch`; the
// plugin entry (`plugin.ts`) passes in the host's `fetch`, `sleep` and
// `credentials.get`.
//
// Every function returns base64 payloads and throws `MediaError` with a
// message meant for the model (and through it, the user).

export class MediaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MediaError";
  }
}

/** The subset of the host's `fetch` the backends use. */
export interface FetchInit {
  method?: string;
  headers?: Record<string, string>;
  json?: unknown;
  multipart?: Array<{ name: string; value: string } | { name: string; filename: string; contentType: string; base64: string }>;
  binary?: boolean;
  timeout?: number;
}
export interface FetchResponse {
  status: number;
  text(): Promise<string>;
  base64(): Promise<string>;
}
export type Fetch = (url: string, init?: FetchInit) => Promise<FetchResponse>;

export type Credential = { apiKey: string } | { accessToken: string; accountId?: string | null };

export interface Endpoints {
  /** `https://api.openai.com/v1` */
  openai: string;
  /** `https://chatgpt.com/backend-api/codex/responses` */
  codex: string;
  /** `https://generativelanguage.googleapis.com/v1beta` */
  gemini: string;
}

export const DEFAULT_ENDPOINTS: Endpoints = {
  openai: "https://api.openai.com/v1",
  codex: "https://chatgpt.com/backend-api/codex/responses",
  gemini: "https://generativelanguage.googleapis.com/v1beta",
};

export interface Deps {
  fetch: Fetch;
  sleep(ms: number): Promise<void>;
  /** The saved credential of a provider; throws when there is none. */
  credential(provider: string): Promise<Credential>;
  endpoints: Endpoints;
  veoPollMs?: number;
  veoMaxWaitMs?: number;
  log?(msg: string): void;
}

/** An input image read from the workspace. */
export interface InputImage {
  name: string;
  mime: string;
  base64: string;
}

export const IMAGE_PROVIDERS = ["openai", "codex", "googlegenai"] as const;
export const VIDEO_PROVIDERS = ["googlegenai"] as const;

/** `provider:name` → its parts. */
export function parseModel(value: string, kind: "image" | "video"): { provider: string; model: string } {
  const text = String(value ?? "").trim();
  const i = text.indexOf(":");
  const provider = i > 0 ? text.slice(0, i).trim() : "";
  const model = i > 0 ? text.slice(i + 1).trim() : "";
  if (!provider || !model) {
    throw new MediaError(`${kind} generation is not configured: set the ${kind} model as 'provider:name' (e.g. ${kind === "image" ? "'openai:gpt-image-1'" : "'googlegenai:veo-3.1-generate-preview'"}) in Settings → Plugins → media-generation.`);
  }
  const allowed: readonly string[] = kind === "image" ? IMAGE_PROVIDERS : VIDEO_PROVIDERS;
  if (!allowed.includes(provider)) {
    throw new MediaError(`provider '${provider}' is not supported for ${kind} generation. Supported providers: ${allowed.join(", ")}.`);
  }
  return { provider, model };
}

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

async function apiKey(deps: Deps, provider: string): Promise<string> {
  let c: Credential;
  try {
    c = await deps.credential(provider);
  } catch (e) {
    throw new MediaError(String((e as Error)?.message ?? e));
  }
  if (!("apiKey" in c) || !c.apiKey) throw new MediaError(`no API key is saved for ${provider}.`);
  return c.apiKey;
}

async function failIfNot200(r: FetchResponse, what: string, limit = 400): Promise<void> {
  if (r.status !== 200) throw new MediaError(`${what} returned ${r.status}: ${clip(await r.text(), limit)}`);
}

async function jsonOf(r: FetchResponse, what: string): Promise<any> {
  try {
    return JSON.parse(await r.text());
  } catch (e) {
    throw new MediaError(`unexpected ${what} response: ${(e as Error).message}`);
  }
}

async function send(deps: Deps, url: string, init: FetchInit, what: string): Promise<FetchResponse> {
  try {
    return await deps.fetch(url, init);
  } catch (e) {
    throw new MediaError(`network failure calling ${what}: ${(e as Error)?.message ?? e}`);
  }
}

// ── images ────────────────────────────────────────────────────────────────

/** Image options: the user's settings, then what the call asked for. */
export interface ImageOptions {
  size?: string;
  quality?: string;
  output_format?: string;
  background?: string;
  aspect_ratio?: string;
  image_size?: string;
}

const pick = (o: Record<string, unknown>, keys: string[]) => {
  const out: Record<string, string> = {};
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "string" && v !== "") out[k] = v;
  }
  return out;
};

export async function generateImage(deps: Deps, modelSetting: string, prompt: string, images: InputImage[], opts: ImageOptions): Promise<string> {
  const { provider, model } = parseModel(modelSetting, "image");
  if (provider === "openai") return openaiImage(deps, model, prompt, images, opts);
  if (provider === "codex") return codexImage(deps, model, prompt, images, opts);
  return geminiImage(deps, model, prompt, images, opts);
}

const OPENAI_MAX_EDIT = 16;

async function openaiImage(deps: Deps, model: string, prompt: string, images: InputImage[], opts: ImageOptions): Promise<string> {
  if (images.length > OPENAI_MAX_EDIT) throw new MediaError(`OpenAI edit supports up to ${OPENAI_MAX_EDIT} input images (${images.length} provided).`);
  const key = await apiKey(deps, "openai");
  const extras = pick(opts as Record<string, unknown>, ["size", "quality", "output_format"]);
  const headers = { Authorization: `Bearer ${key}` };
  let r: FetchResponse;
  if (images.length === 0) {
    r = await send(deps, `${deps.endpoints.openai}/images/generations`, { headers, json: { model, prompt, n: 1, ...extras }, timeout: 120_000 }, "OpenAI Images");
  } else {
    const fields = Object.entries({ model, prompt, n: "1", ...extras }).map(([name, value]) => ({ name, value: String(value) }));
    const files = images.map((i) => ({ name: "image[]", filename: i.name, contentType: i.mime, base64: i.base64 }));
    r = await send(deps, `${deps.endpoints.openai}/images/edits`, { headers, multipart: [...fields, ...files], timeout: 120_000 }, "OpenAI Images edit");
  }
  await failIfNot200(r, "OpenAI Images API");
  const data = await jsonOf(r, "OpenAI");
  const b64 = data?.data?.[0]?.b64_json;
  if (typeof b64 !== "string" || !b64) throw new MediaError("unexpected OpenAI response shape: no data[0].b64_json");
  return b64;
}

export function codexRequestBody(model: string, prompt: string, images: InputImage[], opts: ImageOptions, cacheKey: string): unknown {
  const content: unknown[] = [];
  images.forEach((img, i) => {
    content.push({ type: "input_text", text: `<image name=image${i + 1}>` });
    content.push({ type: "input_image", image_url: `data:${img.mime};base64,${img.base64}`, detail: "high" });
    content.push({ type: "input_text", text: "</image>" });
  });
  content.push({ type: "input_text", text: prompt });
  const extras = pick(opts as Record<string, unknown>, ["size", "quality", "background"]);
  const tool = { type: "image_generation", output_format: (opts.output_format || "png").toLowerCase(), ...extras };
  return {
    model,
    instructions: "",
    input: [{ type: "message", role: "user", content }],
    tools: [tool],
    tool_choice: "auto",
    parallel_tool_calls: false,
    prompt_cache_key: cacheKey,
    stream: true,
    store: false,
    reasoning: null,
  };
}

/** The base64 image in a Codex Responses event stream, or null. */
export function codexImageFromSse(text: string): string | null {
  let image: string | null = null;
  for (const block of text.replace(/\r\n/g, "\n").split("\n\n")) {
    let event = "";
    let data = "";
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data += line.slice(5).trim();
    }
    if (event !== "response.output_item.done" || !data) continue;
    try {
      const item = JSON.parse(data)?.item;
      if (item?.type === "image_generation_call" && item.result) image = String(item.result);
    } catch {
      // A partial or non-JSON event: skip it, like the stream reader would.
    }
  }
  return image;
}

async function codexImage(deps: Deps, model: string, prompt: string, images: InputImage[], opts: ImageOptions): Promise<string> {
  let c: Credential;
  try {
    c = await deps.credential("codex");
  } catch (e) {
    throw new MediaError(String((e as Error)?.message ?? e));
  }
  if (!("accessToken" in c) || !c.accessToken) throw new MediaError("ChatGPT (Codex) is not signed in.");
  const webCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  const id = () => (webCrypto?.randomUUID ? webCrypto.randomUUID() : String(Date.now()));
  const r = await send(
    deps,
    deps.endpoints.codex,
    {
      headers: {
        accept: "text/event-stream, application/json",
        authorization: `Bearer ${c.accessToken}`,
        "chatgpt-account-id": c.accountId ?? "",
        originator: "codex_cli_rs",
        session_id: id(),
        "user-agent": "codex-imagen/0.2.6",
        version: "0.122.0",
        "x-client-request-id": id(),
      },
      json: codexRequestBody(model, prompt, images, opts, id()),
      timeout: 180_000,
    },
    "Codex Images",
  );
  await failIfNot200(r, "Codex Images API");
  const image = codexImageFromSse(await r.text());
  if (!image) throw new MediaError("Codex did not return an image. Account may not be entitled (Plus/Pro required for image generation).");
  return image;
}

const GEMINI_MAX_EDIT = 14;

async function geminiImage(deps: Deps, model: string, prompt: string, images: InputImage[], opts: ImageOptions): Promise<string> {
  if (images.length > GEMINI_MAX_EDIT) throw new MediaError(`Gemini edit supports up to ${GEMINI_MAX_EDIT} input images (${images.length} provided).`);
  const key = await apiKey(deps, "googlegenai");
  const imageConfig: Record<string, string> = {};
  if (opts.aspect_ratio) imageConfig.aspectRatio = opts.aspect_ratio;
  if (opts.image_size) imageConfig.imageSize = opts.image_size;
  const generationConfig: Record<string, unknown> = { responseModalities: ["TEXT", "IMAGE"] };
  if (Object.keys(imageConfig).length) generationConfig.imageConfig = imageConfig;
  const parts: unknown[] = [{ text: prompt }, ...images.map((i) => ({ inline_data: { mime_type: i.mime, data: i.base64 } }))];
  const what = images.length ? "Gemini Images edit" : "Gemini Images";
  const r = await send(
    deps,
    `${deps.endpoints.gemini}/models/${model}:generateContent`,
    { headers: { "x-goog-api-key": key }, json: { contents: [{ parts }], generationConfig }, timeout: 120_000 },
    what,
  );
  await failIfNot200(r, "Gemini Images API");
  const data = await jsonOf(r, "Gemini");
  const candidate = data?.candidates?.[0];
  if (!candidate) throw new MediaError("Gemini response had no candidates.");
  for (const part of candidate?.content?.parts ?? []) {
    const inline = part?.inline_data ?? part?.inlineData;
    const mime = String(inline?.mime_type ?? inline?.mimeType ?? "");
    if (mime.startsWith("image/") && inline?.data) return String(inline.data);
  }
  throw new MediaError("Gemini response had no image part.");
}

// ── video (Veo) ───────────────────────────────────────────────────────────

export interface VideoOptions {
  aspect_ratio?: string;
  resolution?: string;
  duration_seconds?: string;
  negative_prompt?: string;
  person_generation?: string;
  seed?: string;
}

export interface VideoInputs {
  firstFrame?: InputImage;
  lastFrame?: InputImage;
  referenceImages?: InputImage[];
  extendVideo?: string;
}

export const FILES_API_BASE = "https://generativelanguage.googleapis.com/";
const VEO_MAX_REFS = 3;

export function veoParameters(opts: VideoOptions): Record<string, unknown> {
  const map: Array<[keyof VideoOptions, string]> = [
    ["aspect_ratio", "aspectRatio"],
    ["resolution", "resolution"],
    ["duration_seconds", "durationSeconds"],
    ["person_generation", "personGeneration"],
    ["negative_prompt", "negativePrompt"],
    ["seed", "seed"],
  ];
  const out: Record<string, unknown> = {};
  for (const [snake, camel] of map) {
    const v = opts[snake];
    if (v === undefined || v === null || v === "") continue;
    const n = Number(v);
    out[camel] = (camel === "durationSeconds" || camel === "seed") && Number.isFinite(n) ? n : v;
  }
  return out;
}

export function veoInstance(prompt: string, inp: VideoInputs): Record<string, unknown> {
  const inline = (i: InputImage) => ({ bytesBase64Encoded: i.base64, mimeType: i.mime });
  const inst: Record<string, unknown> = { prompt };
  if (inp.firstFrame) inst.image = inline(inp.firstFrame);
  if (inp.lastFrame) inst.lastFrame = inline(inp.lastFrame);
  if (inp.referenceImages?.length) inst.referenceImages = inp.referenceImages.map((i) => ({ image: inline(i), referenceType: "asset" }));
  if (inp.extendVideo) inst.video = { uri: inp.extendVideo };
  return inst;
}

/** Checks the combination of inputs and options Veo accepts. */
export function validateVideo(inp: VideoInputs, opts: VideoOptions): void {
  const refs = inp.referenceImages ?? [];
  if (inp.lastFrame && !inp.firstFrame) throw new MediaError("`last_frame` requires `first_frame` to also be set.");
  if (refs.length > VEO_MAX_REFS) throw new MediaError(`\`reference_images\` supports up to ${VEO_MAX_REFS} entries (${refs.length} provided).`);
  if (refs.length && inp.lastFrame) throw new MediaError("`reference_images` and `last_frame` are mutually exclusive on Veo.");
  if (inp.extendVideo !== undefined) {
    if (inp.firstFrame || inp.lastFrame || refs.length) throw new MediaError("`extend_video` is mutually exclusive with `first_frame`, `last_frame`, and `reference_images`.");
    if (!inp.extendVideo.startsWith(FILES_API_BASE)) throw new MediaError(`\`extend_video\` must be a Files API URI starting with '${FILES_API_BASE}' (got '${clip(inp.extendVideo, 80)}').`);
    if (opts.aspect_ratio && opts.aspect_ratio !== "16:9") throw new MediaError(`video extension only supports 16:9 aspect ratio (got '${opts.aspect_ratio}').`);
    if (opts.resolution && opts.resolution !== "720p") throw new MediaError(`video extension only supports 720p resolution (got '${opts.resolution}').`);
    if (opts.duration_seconds && opts.duration_seconds !== "8") throw new MediaError(`video extension requires duration_seconds='8' (got '${opts.duration_seconds}').`);
  }
}

export async function generateVideo(deps: Deps, modelSetting: string, prompt: string, inp: VideoInputs, opts: VideoOptions): Promise<{ base64: string; uri: string }> {
  const { model } = parseModel(modelSetting, "video");
  validateVideo(inp, opts);
  const key = await apiKey(deps, "googlegenai");
  const headers = { "x-goog-api-key": key };
  const params = veoParameters(opts);
  const payload: Record<string, unknown> = { instances: [veoInstance(prompt, inp)] };
  if (Object.keys(params).length) payload.parameters = params;
  const start = await send(deps, `${deps.endpoints.gemini}/models/${model}:predictLongRunning`, { headers, json: payload, timeout: 60_000 }, "Veo");
  await failIfNot200(start, "Veo API");
  const op = (await jsonOf(start, "Veo start"))?.name;
  if (typeof op !== "string" || !op) throw new MediaError("Veo start response had no operation name.");
  deps.log?.(`veo operation started: ${op}`);

  const pollMs = deps.veoPollMs ?? 10_000;
  const deadline = Date.now() + (deps.veoMaxWaitMs ?? 600_000);
  let done: any;
  for (;;) {
    const r = await send(deps, `${deps.endpoints.gemini}/${op.replace(/^\/+/, "")}`, { headers, timeout: 60_000 }, "Veo operation poll");
    await failIfNot200(r, "Veo operation poll");
    const data = await jsonOf(r, "Veo operation");
    if (data?.done === true) {
      if (data.error && typeof data.error === "object") throw new MediaError(`Veo operation failed: ${data.error.message || JSON.stringify(data.error)}`);
      done = data;
      break;
    }
    if (Date.now() >= deadline) throw new MediaError(`Veo operation '${op}' did not complete within ${Math.round((deps.veoMaxWaitMs ?? 600_000) / 1000)}s.`);
    await deps.sleep(pollMs);
  }
  const uri = done?.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri;
  if (typeof uri !== "string" || !uri) throw new MediaError("Veo operation completed but no video URI was returned.");
  if (!/^https?:\/\//.test(uri)) throw new MediaError(`Veo returned a video URI that is not http(s): ${clip(uri, 80)}`);
  const dl = await send(deps, uri, { headers, binary: true, timeout: 300_000 }, "Veo video download");
  if (dl.status !== 200) throw new MediaError(`Veo video download returned ${dl.status}: ${clip(await dl.text(), 200)}`);
  return { base64: await dl.base64(), uri };
}
