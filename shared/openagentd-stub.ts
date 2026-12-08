// A stand-in for the `openagentd` module, enough to import a plugin's code in
// `bun test` and call its pure functions. Network, credentials and OAuth calls
// throw: tests that need them belong in scripts/try-local.mjs instead.
import { createHash, randomBytes, randomUUID } from "node:crypto";

const offline = (name: string) => () => {
  throw new Error(`${name} is not available in unit tests`);
};

export function openagentdStub(extra: Record<string, unknown> = {}) {
  class ProviderError extends Error {}
  class HttpError extends ProviderError {
    constructor(public status: number, message: string) {
      super(message);
    }
  }
  const parseQuery = (qs: string) => {
    const out: Record<string, string[]> = {};
    for (const [k, v] of new URLSearchParams(qs)) if (v !== "") (out[k] ??= []).push(v);
    return out;
  };
  return {
    definePlugin: (p: unknown) => p,
    defineProvider: (p: unknown) => p,
    fetch: offline("fetch"),
    listen: offline("listen"),
    credentialStore: offline("credentialStore"),
    log: { debug() {}, info() {}, warn() {}, error() {} },
    sleep: async () => {},
    crypto: {
      randomBytes: (n: number) => new Uint8Array(randomBytes(n)),
      randomHex: (n: number) => randomBytes(n).toString("hex"),
      randomUUID: () => randomUUID(),
      uuid7: () => randomUUID(),
      sha256: (d: string | Uint8Array) => new Uint8Array(createHash("sha256").update(d).digest()),
      sha256Hex: (d: string | Uint8Array) => createHash("sha256").update(d).digest("hex"),
    },
    base64: {
      encode: (d: string | Uint8Array, o: { url?: boolean; pad?: boolean } = {}) => {
        const s = Buffer.from(d as any).toString(o.url ? "base64url" : "base64");
        return o.url && o.pad ? s + "=".repeat((4 - (s.length % 4)) % 4) : s;
      },
      decode: (t: string, o: { url?: boolean } = {}) => new Uint8Array(Buffer.from(t, o.url ? "base64url" : "base64")),
    },
    utf8: { encode: (s: string) => new TextEncoder().encode(s), decode: (b: Uint8Array) => new TextDecoder().decode(b) },
    url: {
      quotePlus: (s: string) => encodeURIComponent(s).replace(/%20/g, "+"),
      encodeForm: (pairs: Record<string, string> | [string, string][]) => new URLSearchParams(pairs as any).toString(),
      parseQuery,
      queryOf: (text: string) => {
        try {
          return new URL(text).search.slice(1);
        } catch {
          return "";
        }
      },
    },
    gemini: { convertMessages: offline("gemini.convertMessages"), normalizeTurns: offline("gemini.normalizeTurns"), convertTools: offline("gemini.convertTools") },
    pyJsonDumps: (v: unknown) => JSON.stringify(v),
    pyRepr: (s: string) => `'${s}'`,
    parseIsoTimestamp: (t: string | null | undefined) => (t ? Date.parse(t) / 1000 : null),
    httpStatusMessage: (status: number, u: string) => `HTTP ${status} for ${u}`,
    platform: "macos",
    version: "test",
    ProviderError,
    HttpError,
    AuthError: class extends ProviderError {},
    ValueError: class extends ProviderError {},
    UnconfiguredError: class extends ProviderError {},
    NetworkError: class extends ProviderError {},
    ...extra,
  };
}
