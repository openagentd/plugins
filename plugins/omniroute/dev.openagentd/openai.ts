export interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string }; }
export interface ContentBlock { type: string; text?: string; url?: string; data?: string; media_type?: string; detail?: string; }
export interface ChatMessage { role: string; content?: string | null; parts?: ContentBlock[] | null; reasoning_content?: string | null; tool_calls?: ToolCall[] | null; tool_call_id?: string; name?: string | null; }
export interface Usage { prompt_tokens: number; completion_tokens: number; total_tokens: number; cached_tokens?: number | null; thoughts_tokens?: number | null; }
export interface Delta { role?: string | null; content?: string | null; reasoning_content?: string | null; tool_calls?: { index?: number | null; id?: string | null; function?: { name?: string | null; arguments?: string | null } | null }[] | null; }
export interface StreamEvent { delta?: Delta; finishReason?: string | null; usage?: Usage | null; }
export interface ToolCallState { next: number; last: number; id: string; named: boolean; }
export const newToolCallState = (): ToolCallState => ({ next: 0, last: -1, id: "", named: false });
function toolCallIndex(c: any, state: ToolCallState): number {
  const id = typeof c?.id === "string" ? c.id : "", named = typeof c?.function?.name === "string" && c.function.name !== "";
  if (Number.isFinite(c?.index)) {
    const index = c.index as number;
    state.last = index; state.next = Math.max(state.next, index + 1);
    if (id) state.id = id;
    if (named) state.named = true;
    return index;
  }
  if (id && state.last >= 0 && state.id === id) { if (named) state.named = true; return state.last; }
  if (id || state.last < 0 || (named && state.named)) {
    const index = state.next++;
    state.last = index; state.id = id; state.named = named;
    return index;
  }
  if (named) state.named = true;
  return state.last;
}
export interface ModelCall { messages: ChatMessage[]; tools: Record<string, any>[] | null; kwargs: Record<string, any>; stream: boolean; }
export interface HttpRequest { url: string; method?: string; headers?: Record<string, string>; body: any; timeoutMs?: number | null; }
const DROPPED_KWARGS = ["prompt_cache_key", "thinking", "stream", "model", "messages", "tools"];
const EFFORT = new Set(["minimal", "low", "medium", "high"]);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
export function contentOf(m: ChatMessage): string | any[] | null {
  const parts = Array.isArray(m.parts) ? m.parts : [], images = parts.filter((p) => p.type === "image_url" || p.type === "image_data");
  if (!images.length) return m.content ?? null;
  const out: any[] = [];
  if (text(m.content)) out.push({ type: "text", text: m.content });
  for (const p of parts) {
    if (p.type === "text" && text(p.text)) out.push({ type: "text", text: p.text });
    else if (p.type === "image_url" && text(p.url)) out.push({ type: "image_url", image_url: { url: p.url, ...(p.detail ? { detail: p.detail } : {}) } });
    else if (p.type === "image_data" && text(p.data)) out.push({ type: "image_url", image_url: { url: `data:${p.media_type || "image/png"};base64,${p.data}` } });
  }
  return out.length ? out : (m.content ?? null);
}
export function convertMessages(messages: ChatMessage[]): any[] {
  const out: any[] = [];
  for (const m of messages) {
    if (m.role === "tool") { out.push({ role: "tool", tool_call_id: m.tool_call_id ?? "", content: m.content ?? "" }); continue; }
    if (m.role === "assistant") {
      const calls = (m.tool_calls ?? []).map((c) => ({ id: c.id, type: "function", function: { name: c.function?.name ?? "", arguments: c.function?.arguments ?? "" } }));
      const a: any = { role: "assistant", content: m.content ?? null };
      if (calls.length) a.tool_calls = calls;
      out.push(a);
      continue;
    }
    out.push({ role: m.role, content: contentOf(m) });
  }
  return out;
}
export function convertKwargs(kwargs: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(kwargs ?? {})) {
    if (v === undefined || v === null || DROPPED_KWARGS.includes(k)) continue;
    if (k === "thinking_level") { if (EFFORT.has(String(v))) out.reasoning_effort = String(v); continue; }
    out[k] = v;
  }
  return out;
}
export interface RequestOptions { baseUrl: string; apiKey: string; model: string; headers?: Record<string, string>; timeoutMs?: number | null; }
export function buildRequest(call: ModelCall, opts: RequestOptions): HttpRequest {
  const body: Record<string, any> = { model: opts.model, messages: convertMessages(call.messages ?? []), stream: !!call.stream, ...convertKwargs(call.kwargs ?? {}) };
  if (call.tools && call.tools.length) body.tools = call.tools;
  if (call.stream) body.stream_options = { include_usage: true };
  return { url: `${opts.baseUrl}/v1/chat/completions`, method: "POST", headers: { Authorization: `Bearer ${opts.apiKey}`, "Content-Type": "application/json", ...(opts.headers ?? {}) }, body, timeoutMs: opts.timeoutMs ?? null };
}
export function convertUsage(u: any): Usage | null {
  if (!u || typeof u !== "object") return null;
  const n = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const prompt = n(u.prompt_tokens ?? u.input_tokens), completion = n(u.completion_tokens ?? u.output_tokens);
  const usage: Usage = { prompt_tokens: prompt, completion_tokens: completion, total_tokens: n(u.total_tokens) || prompt + completion };
  const cached = u.prompt_tokens_details?.cached_tokens ?? u.cached_tokens ?? u.cache_read_input_tokens;
  if (cached !== undefined && cached !== null) usage.cached_tokens = n(cached);
  const thoughts = u.completion_tokens_details?.reasoning_tokens ?? u.reasoning_tokens;
  if (thoughts !== undefined && thoughts !== null) usage.thoughts_tokens = n(thoughts);
  return usage;
}
export function parseStreamEvent(data: any, state: ToolCallState = newToolCallState()): StreamEvent | null {
  if (!data || typeof data !== "object") return null;
  const frame = errorFrame(data);
  if (frame) throw new StreamError(frame);
  const usage = convertUsage(data.usage), choice = Array.isArray(data.choices) ? data.choices[0] : undefined;
  if (!choice) return usage ? { usage } : null;
  const raw = choice.delta ?? {}, delta: Delta = {};
  if (typeof raw.role === "string") delta.role = raw.role;
  if (typeof raw.content === "string" && raw.content !== "") delta.content = raw.content;
  const reasoning = raw.reasoning_content ?? raw.reasoning ?? raw.thinking;
  if (typeof reasoning === "string" && reasoning !== "") delta.reasoning_content = reasoning;
  if (Array.isArray(raw.tool_calls) && raw.tool_calls.length) delta.tool_calls = raw.tool_calls.map((c: any, i: number) => ({
    index: toolCallIndex(c, state),
    ...(typeof c?.id === "string" ? { id: c.id } : {}),
    function: { ...(typeof c?.function?.name === "string" ? { name: c.function.name } : {}), ...(typeof c?.function?.arguments === "string" ? { arguments: c.function.arguments } : {}) },
  }));
  const event: StreamEvent = {};
  if (Object.keys(delta).length) event.delta = delta;
  if (typeof choice.finish_reason === "string") event.finishReason = choice.finish_reason;
  if (usage) event.usage = usage;
  return Object.keys(event).length ? event : null;
}
export interface ErrorFrame { status: number; body: string; headers: [string, string][]; }
const FRAME_STATUS: Record<string, number> = {
  invalid_request_error: 400, authentication_error: 401, permission_error: 403, not_found_error: 404, model_not_found: 404,
  request_too_large: 413, rate_limit_error: 429, api_error: 500, server_error: 500, overloaded_error: 529,
};
/** The HTTP status and body of an in-stream `{"error": …}` frame, or null for any other frame. */
export function errorFrame(data: any): ErrorFrame | null {
  if (!data || typeof data !== "object" || !data.error) return null;
  const e = typeof data.error === "object" ? data.error : {};
  const kind = String(e.type ?? e.code ?? "").toLowerCase(), code = String(e.code ?? "").toLowerCase();
  const status = Number.isFinite(e.status) ? Number(e.status) : FRAME_STATUS[kind] ?? FRAME_STATUS[code] ?? 500;
  return { status, body: JSON.stringify(data), headers: [] };
}
/** Thrown from `parseStreamEvent` for an in-stream error frame; the host maps `kind`/`status`/`body`/`headers` to an `HttpError`. */
export class StreamError extends Error {
  kind = "http"; status: number; body: string; headers: [string, string][];
  constructor(frame: ErrorFrame) { super(`OmniRoute stream error (HTTP ${frame.status}): ${errorMessage(frame.body) || "the gateway ended the stream with an error"}`); this.status = frame.status; this.body = frame.body; this.headers = frame.headers; }
}
export interface AssistantMessage { role: "assistant"; content?: string | null; reasoning_content?: string | null; tool_calls?: ToolCall[] | null; }
export function parseResponse(data: any): { message: AssistantMessage; usage?: Usage | null } {
  const choice = Array.isArray(data?.choices) ? data.choices[0] : undefined, m = choice?.message ?? {};
  const message: AssistantMessage = { role: "assistant", content: typeof m.content === "string" ? m.content : null };
  const reasoning = m.reasoning_content ?? m.reasoning ?? m.thinking;
  if (typeof reasoning === "string" && reasoning !== "") message.reasoning_content = reasoning;
  const calls = Array.isArray(m.tool_calls) ? m.tool_calls : [];
  if (calls.length) message.tool_calls = calls.map((c: any, i: number) => ({
    id: typeof c?.id === "string" && c.id ? c.id : `call_${i}`, type: "function" as const,
    function: { name: c?.function?.name ?? "", arguments: typeof c?.function?.arguments === "string" ? c.function.arguments : JSON.stringify(c?.function?.arguments ?? {}) },
  }));
  return { message, usage: convertUsage(data?.usage) };
}
export interface HttpErrorInfo { status: number; url: string; headers: [string, string][]; body: string; stream: boolean; }
export interface MappedError { kind: string; message: string; retryAfterSeconds?: number; }
export function errorMessage(body: string): string {
  try {
    const v = JSON.parse(body), e = v?.error ?? v, parts = [e?.message, e?.code && e.code !== e?.message ? `(${e.code})` : ""].filter(Boolean);
    if (parts.length) return parts.join(" ");
  } catch {}
  return body.trim().slice(0, 500);
}
const headerOf = (headers: [string, string][], name: string): string | undefined => headers.find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];
export function mapError(err: HttpErrorInfo, model: string): MappedError {
  const detail = errorMessage(err.body), suffix = detail ? `: ${detail}` : "";
  switch (err.status) {
    case 401: case 403: return { kind: "auth", message: `OmniRoute rejected the API key${suffix}. Check Settings → Models → OmniRoute (community), and that the key is still active in the OmniRoute dashboard.` };
    case 404: return { kind: "not_found", message: model ? `OmniRoute does not serve the model '${model}'${suffix}. Run the omniroute_models tool to see what this key can reach.` : `OmniRoute returned 404${suffix}. Check the gateway URL and that the address exists.` };
    case 429: { const retry = Number(headerOf(err.headers, "retry-after")); return { kind: "rate_limit", message: `OmniRoute is rate-limited${suffix}.`, ...(Number.isFinite(retry) && retry > 0 ? { retryAfterSeconds: retry } : {}) }; }
    case 503: return { kind: "unavailable", message: `OmniRoute had no healthy route${model ? ` for '${model}'` : ""}${suffix}. A subscription-only combo returns this when no plan quota is left.` };
    default: return { kind: "http", message: `OmniRoute returned ${err.status}${suffix}` };
  }
}
