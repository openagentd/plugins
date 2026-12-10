// The scrubber's detectors, outside OpenAgentd: `openagentd` is replaced by a
// stub with the two things scrub.ts uses (env, log). Run with `bun test`.

import { expect, mock, test } from "bun:test";

const warnings: string[] = [];
mock.module("openagentd", () => ({
  env: { all: () => ({ GITHUB_TOKEN: "ghs_realTokenValue123", PGPASSWORD: "short", PATH: "/usr/bin", OPENAI_API_KEY: "changeme" }), get: () => null },
  log: { warn: (m: string) => warnings.push(m), info() {}, debug() {}, error() {} },
}));

const { scrub, scrubToolOutput, sensitiveEnvironmentValues } = await import("../dev.openagentd/scrub.ts");

test("environment values: long, non-placeholder, sensitive names only", () => {
  expect(sensitiveEnvironmentValues()).toEqual(["ghs_realTokenValue123"]);
});

test.each([
  ["Authorization: Bearer abc.def-123", "Authorization: Bearer [REDACTED]"],
  ["postgres://app:hunter2pass@db:5432/x", "postgres://app:[REDACTED]@db:5432/x"],
  ['OPENAI_API_KEY="sk-live-1234567890abcdef"', 'OPENAI_API_KEY="[REDACTED]"'],
  ["password: changeme", "password: changeme"],
  ["key AKIAABCDEFGHIJKLMNOP here", "key [REDACTED] here"],
])("%s", (input, expected) => {
  expect(scrub(input)[0]).toBe(expected);
});

test("private keys are replaced whole", () => {
  const pem = "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\ndef\n-----END OPENSSH PRIVATE KEY-----";
  const [out, n] = scrub(`before\n${pem}\nafter`);
  expect(n).toBe(1);
  expect(out).not.toContain("abc");
  expect(out).toContain("before");
  expect(out).toContain("after");
});

test("exact environment values are redacted wherever they appear", () => {
  expect(scrub("token=ghs_realTokenValue123;", ["ghs_realTokenValue123"])[0]).toBe("token=[REDACTED];");
});

test("the hook rewrites output and logs a count, never the value", () => {
  const out = { output: "GITHUB_TOKEN=ghs_realTokenValue123" };
  expect(scrubToolOutput({ tool: "shell", session_id: "s", call_id: "c" }, out, ["ghs_realTokenValue123"])).toBeGreaterThan(0);
  expect(out.output).not.toContain("ghs_realTokenValue123");
  expect(warnings.at(-1)).toMatch(/secret_scrubber_redacted tool=shell .*count=\d/);
  expect(warnings.join("\n")).not.toContain("ghs_realTokenValue123");
  const clean = { output: "nothing secret" };
  expect(scrubToolOutput({}, clean, [])).toBe(0);
  expect(clean.output).toBe("nothing secret");
});
