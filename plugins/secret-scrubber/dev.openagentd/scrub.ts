// Redact credentials from tool results before they reach model context.
// TypeScript port of secret_scrubber.py for OpenAgentd v3.
//
// Applies conservative detectors for common credential shapes plus exact
// matches for values held in sensitive environment variables. It never logs
// the matched values and leaves the result unchanged when nothing is found.
//
// The regexes reproduce Python `re` semantics for `str` patterns: `\b` and
// `\s` are Unicode-aware there, so they are spelled out explicitly below.

import { env, log } from "openagentd";

const REDACTED = "[REDACTED]";
const REDACTED_PRIVATE_KEY = "[REDACTED PRIVATE KEY]";
const PLACEHOLDER_VALUES = new Set(["change-me", "changeme", "example", "placeholder", "redacted", "replace-me", "replace_me", "secret", "test"]);

/** Python `\s` (str patterns). */
const S = "[\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]";
const S_INNER = S.slice(1, -1);
/** Python `\w` (str patterns) and `\b`. */
const W = "[\\p{L}\\p{N}_]";
const B = `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`;

const PRIVATE_KEY_RE = /-----BEGIN (?<label>(?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY)-----.*?-----END \k<label>-----/gsu;
const AUTHORIZATION_RE = new RegExp(`(${B}(?:authorization|proxy-authorization)${S}*[:=]${S}*(?:bearer|basic)${S}+)([^${S_INNER},;]+)`, "giu");
const CREDENTIAL_URL_RE = new RegExp(`(${B}[a-z][a-z0-9+.-]*://[^${S_INNER}/:@]+:)([^${S_INNER}/@]+)(@)`, "giu");
const ASSIGNMENT_RE = new RegExp(
  `((?:["']?)${B}(?:[a-z0-9]+[_-])*(?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd|pwd|secret|private[_-]?key)(?:["']?)${S}*[:=]${S}*)(["']?)([^${S_INNER}"',;]+)(["']?)`,
  "giu",
);
const KNOWN_TOKEN_RES = [
  `${B}sk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}${B}`,
  `${B}github_pat_[A-Za-z0-9_]{20,}${B}`,
  `${B}gh[pousr]_[A-Za-z0-9]{20,}${B}`,
  `${B}xox[baprs]-[A-Za-z0-9-]{10,}${B}`,
  `${B}AKIA[0-9A-Z]{16}${B}`,
  `${B}eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}${B}`,
].map((p) => new RegExp(p, "gu"));
const SENSITIVE_ENV_NAME_RE = /(?:API_KEY|ACCESS_TOKEN|AUTH_TOKEN|CLIENT_SECRET|PRIVATE_KEY|PASSWORD|PASSWD|CREDENTIAL|SECRET|TOKEN|COOKIE)/iu;
const STRIP_RE = new RegExp(`^${S}+|${S}+$`, "gu");

const cpLen = (s: string) => Array.from(s).length;
const pyStrip = (s: string) => s.replace(STRIP_RE, "");

/** Values of sensitive-looking environment variables the plugin may read (`permissions.env`). */
export function sensitiveEnvironmentValues(): string[] {
  const values = new Set<string>();
  for (const [name, value] of Object.entries(env.all())) {
    if (!SENSITIVE_ENV_NAME_RE.test(name)) continue;
    const stripped = pyStrip(value);
    if (
      cpLen(stripped) < 8 ||
      PLACEHOLDER_VALUES.has(stripped.toLowerCase()) ||
      stripped === REDACTED ||
      stripped.startsWith("/") ||
      stripped.startsWith("./") ||
      stripped.startsWith("../")
    ) {
      continue;
    }
    values.add(stripped);
  }
  return [...values].sort((a, b) => cpLen(b) - cpLen(a));
}

/** `re.subn(pattern, repl, text)`. */
function subn(re: RegExp, text: string, repl: (m: string, ...groups: string[]) => string): [string, number] {
  let n = 0;
  const out = text.replace(re, (m: string, ...rest: any[]) => {
    n += 1;
    return repl(m, ...rest.filter((x) => typeof x === "string" || x === undefined).map((x) => x ?? ""));
  });
  return [out, n];
}

/** `_scrub(text, environment_values=...)` → [scrubbed, replacements]. */
export function scrub(text: string, environmentValues: string[] = []): [string, number] {
  let s = text;
  let total = 0;
  for (const value of [...new Set(environmentValues)].sort((a, b) => cpLen(b) - cpLen(a))) {
    if (!value || value === REDACTED) continue;
    const occurrences = s.split(value).length - 1;
    if (occurrences) {
      s = s.replaceAll(value, REDACTED);
      total += occurrences;
    }
  }
  let n: number;
  [s, n] = subn(PRIVATE_KEY_RE, s, () => REDACTED_PRIVATE_KEY);
  total += n;
  [s, n] = subn(AUTHORIZATION_RE, s, (_m, g1) => `${g1}${REDACTED}`);
  total += n;
  [s, n] = subn(CREDENTIAL_URL_RE, s, (_m, g1, _g2, g3) => `${g1}${REDACTED}${g3}`);
  total += n;
  [s, n] = subn(ASSIGNMENT_RE, s, (m, prefix, open, value, close) => {
    if (PLACEHOLDER_VALUES.has(value.toLowerCase()) || value === REDACTED) return m;
    const q = open === close ? open : "";
    return `${prefix}${q}${REDACTED}${q}`;
  });
  total += n;
  for (const re of KNOWN_TOKEN_RES) {
    [s, n] = subn(re, s, () => REDACTED);
    total += n;
  }
  return [s, total];
}

/** The `tool.after` hook: scrub `output.output` in place and log how many values went. */
export function scrubToolOutput(
  input: { tool?: string; session_id?: string | null; call_id?: string },
  output: { output: unknown },
  environmentValues: string[],
): number {
  const result = output.output;
  if (typeof result !== "string" || !result) return 0;
  const [scrubbed, count] = scrub(result, environmentValues);
  if (count) {
    output.output = scrubbed;
    log.warn(`secret_scrubber_redacted tool=${input.tool ?? "None"} session=${input.session_id ?? "None"} call_id=${input.call_id ?? "None"} count=${count}`);
  }
  return count;
}
