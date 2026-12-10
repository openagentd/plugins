// media-generation: `generate_image` and `generate_video`, saved into the
// workspace of the session that calls them. Agents reach them through the
// `mcp` tool (server `media-generation`); the `media` skill tells them how.

import { credentials, defineTool, fetch, log, settings, sleep, type Plugin } from "openagentd";
import {
  DEFAULT_ENDPOINTS,
  generateImage,
  generateVideo,
  MediaError,
  type Deps,
  type InputImage,
} from "./backends.ts";

const IMAGE_FORMATS = ["png", "jpeg", "webp"];
const MAX_INPUT_BYTES = 5 * 1024 * 1024;

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
};

type Settings = Record<string, string | undefined>;

/** A settings value, with "default" (the form's "provider default") meaning unset. */
const opt = (s: Settings, key: string): string | undefined => {
  const v = s[key];
  return typeof v === "string" && v !== "" && v !== "default" ? v : undefined;
};

function deps(s: Settings): Deps {
  return {
    fetch: fetch as unknown as Deps["fetch"],
    sleep,
    credential: (provider) => credentials.get(provider),
    endpoints: {
      openai: opt(s, "openai_base_url") ?? DEFAULT_ENDPOINTS.openai,
      codex: opt(s, "codex_url") ?? DEFAULT_ENDPOINTS.codex,
      gemini: opt(s, "gemini_base_url") ?? DEFAULT_ENDPOINTS.gemini,
    },
    veoPollMs: Number(opt(s, "veo_poll_seconds") ?? 10) * 1000,
    log: (m) => log.info(m),
  };
}

/** A file name in the workspace root: the slug the model asked for, or a random one. */
function fileName(raw: unknown, prefix: string, ext: string): string {
  const random = () => `${prefix}-${Math.random().toString(16).slice(2, 10)}`;
  let stem = typeof raw === "string" ? raw.replace(/\.[^.]*$/, "") : "";
  stem = stem.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return `${stem || random()}.${ext}`;
}

function readImage(ctx: any, path: unknown): InputImage {
  const p = typeof path === "string" ? path.trim() : "";
  if (!p) throw new MediaError("input image path is empty; name a file in the workspace.");
  let b64: string;
  try {
    b64 = ctx.files.read(p, { encoding: "base64" });
  } catch (e) {
    throw new MediaError(`input image '${p}': ${(e as Error)?.message ?? e}`);
  }
  if (Math.floor((b64.length * 3) / 4) > MAX_INPUT_BYTES) throw new MediaError(`input image '${p}' is larger than ${MAX_INPUT_BYTES} bytes.`);
  const name = p.split(/[\\/]/).pop() || "image";
  const ext = (name.split(".").pop() || "").toLowerCase();
  return { name, mime: MIME[ext] ?? "application/octet-stream", base64: b64 };
}

const strings = (v: unknown): string[] | undefined => (Array.isArray(v) && v.length ? v.map(String) : undefined);
const errorText = (e: unknown) => `Error: ${e instanceof MediaError ? e.message : String((e as Error)?.message ?? e)}`;

const generate_image = defineTool({
  name: "generate_image",
  description:
    "Create or edit an image in the session workspace. Returns `![alt](file.ext)` markdown; include it verbatim in your reply. On failure returns `Error: ...`.",
  input: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "Visual description for text-to-image generation, or the transformation to apply when `images` is provided." },
      filename: { type: "string", description: "Optional slug for the saved file in the workspace (no extension)." },
      images: {
        type: "array",
        items: { type: "string" },
        maxItems: 16,
        description: "Workspace-relative input images (1–16). When provided, edits them instead of generating from text; `prompt` describes the transformation.",
      },
      size: { type: "string", enum: ["auto", "1024x1024", "1536x1024", "1024x1536"], description: "(OpenAI and Codex image models) Output size." },
      output_format: { type: "string", enum: IMAGE_FORMATS, description: "(OpenAI and Codex image models) Output file format." },
      aspect_ratio: { type: "string", enum: ["1:1", "3:4", "4:3", "9:16", "16:9"], description: "(Gemini image models) Aspect ratio." },
      image_size: { type: "string", enum: ["0.5K", "1K", "2K", "4K"], description: "(Gemini image models) Output resolution." },
    },
    required: ["prompt"],
  },
  async run(a: any, ctx: any) {
    try {
      const prompt = String(a.prompt ?? "").trim();
      if (!prompt) throw new MediaError("prompt is required.");
      const s = settings() as Settings;
      const images = (strings(a.images) ?? []).map((p) => readImage(ctx, p));
      const opts = {
        size: a.size ?? opt(s, "image_size_openai"),
        quality: opt(s, "image_quality"),
        output_format: a.output_format ?? opt(s, "image_output_format"),
        aspect_ratio: a.aspect_ratio ?? opt(s, "image_aspect_ratio"),
        image_size: a.image_size ?? opt(s, "image_size"),
      };
      const b64 = await generateImage(deps(s), String(s.image_model ?? ""), prompt, images, opts);
      const ext = IMAGE_FORMATS.includes(opts.output_format ?? "") ? opts.output_format! : "png";
      const saved = ctx.files.write(fileName(a.filename, "image", ext), b64, { encoding: "base64" });
      return `![${prompt}](${saved.path})`;
    } catch (e) {
      return errorText(e);
    }
  },
});

const generate_video = defineTool({
  name: "generate_video",
  description:
    "Generate a video clip in the session workspace using Veo. Use first_frame for image-to-video, last_frame for interpolation, reference_images for subject consistency, or extend_video to extend a clip. Returns `![alt](file.mp4)` markdown; include it verbatim in your reply. On failure returns `Error: ...`.",
  input: {
    type: "object",
    properties: {
      prompt: { type: "string", description: "Text description of the video, including camera direction, action, style, ambiance, and dialogue." },
      filename: { type: "string", description: "Optional slug for the saved file (no extension)." },
      first_frame: { type: "string", description: "Workspace-relative starting frame. Combine with `last_frame` for first-to-last-frame interpolation." },
      last_frame: { type: "string", description: "Workspace-relative ending frame; requires `first_frame` and is mutually exclusive with `reference_images`." },
      reference_images: {
        type: "array",
        items: { type: "string" },
        maxItems: 3,
        description: "Workspace-relative reference images (up to 3) whose subject or appearance is preserved. Mutually exclusive with `last_frame`.",
      },
      aspect_ratio: { type: "string", enum: ["16:9", "9:16"], description: "Output aspect ratio; must be '16:9' with `extend_video`." },
      resolution: { type: "string", enum: ["720p", "1080p", "4k"], description: "Output resolution; 1080p and 4k require 8 s duration." },
      duration_seconds: { type: "string", enum: ["4", "6", "8"], description: "Clip duration; must be '8' with 1080p, 4k, or reference_images." },
      extend_video: {
        type: "string",
        description: "Files API URI of a previously Veo-generated video. Mutually exclusive with input images; output is always 16:9 / 720p / 8 s.",
      },
    },
    required: ["prompt"],
  },
  async run(a: any, ctx: any) {
    try {
      const prompt = String(a.prompt ?? "").trim();
      if (!prompt) throw new MediaError("prompt is required.");
      const s = settings() as Settings;
      const inputs = {
        firstFrame: a.first_frame ? readImage(ctx, a.first_frame) : undefined,
        lastFrame: a.last_frame ? readImage(ctx, a.last_frame) : undefined,
        referenceImages: strings(a.reference_images)?.map((p) => readImage(ctx, p)),
        extendVideo: typeof a.extend_video === "string" ? a.extend_video : undefined,
      };
      // An extension keeps Veo's fixed 16:9 / 720p / 8 s unless the call asked otherwise.
      const fromSettings = (key: string) => (inputs.extendVideo === undefined ? opt(s, key) : undefined);
      const opts = {
        aspect_ratio: a.aspect_ratio ?? fromSettings("video_aspect_ratio"),
        resolution: a.resolution ?? fromSettings("video_resolution"),
        duration_seconds: a.duration_seconds ?? fromSettings("video_duration_seconds"),
      };
      const { base64, uri } = await generateVideo(deps(s), String(s.video_model ?? ""), prompt, inputs, opts);
      const saved = ctx.files.write(fileName(a.filename, "video", "mp4"), base64, { encoding: "base64" });
      return `![${prompt}](${saved.path})\n\nTo extend this video, pass \`extend_video="${uri}"\`.`;
    } catch (e) {
      return errorText(e);
    }
  },
});

export default {
  tools: [generate_image, generate_video],
} satisfies Plugin;
