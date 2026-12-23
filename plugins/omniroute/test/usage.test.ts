import { describe, expect, test } from "bun:test";
import { connectionLimit, isoToEpoch, parseUsage, personalLimit, quotaWindow, usageRefusal, usedPercent } from "../dev.openagentd/usage.ts";
test("isoToEpoch reads a timestamp, and anything else is null", () => { expect(isoToEpoch("2026-12-16T04:34:26.739Z")).toBe(1797395666); expect(isoToEpoch("not a date")).toBeNull(); expect(isoToEpoch(undefined)).toBeNull(); });
test("usedPercent needs a real limit", () => { expect(usedPercent(1.25, 5)).toBe(25); expect(usedPercent(10, 5)).toBe(100); expect(usedPercent(1, 0)).toBeUndefined(); expect(usedPercent(undefined, 5)).toBeUndefined(); });
describe("quotaWindow", () => {
  test("takes used, or derives it from remaining", () => {
    expect(quotaWindow("fiveHour", { usedPercent: 60, resetsAtIso: "2026-12-16T04:34:26.739Z" })).toEqual({ used_percent: 60, window_minutes: 300, resets_at: 1797395666 }); expect(quotaWindow("weekly", { remainingPercent: 40 })).toEqual({ used_percent: 60, window_minutes: 10080, resets_at: null });
  });
  test("an unknown window keeps its numbers but names no length", () => { expect(quotaWindow("fortnightly", { usedPercent: 10 })?.window_minutes).toBeNull(); });
  test("a window with no percentage is skipped", () => { expect(quotaWindow("daily", {})).toBeNull(); expect(quotaWindow("daily", null)).toBeNull(); });
});
test("a connection's windows become primary and secondary, shortest first", () => {
  expect(connectionLimit({ connectionId: "conn-1", provider: "claude", plan: "max", quotas: { weekly: { usedPercent: 20 }, fiveHour: { usedPercent: 80 } } })).toEqual({ limit_id: "conn-1", limit_name: "claude", primary: { used_percent: 80, window_minutes: 300, resets_at: null }, secondary: { used_percent: 20, window_minutes: 10080, resets_at: null }, plan_type: "max" });
  expect(connectionLimit({ provider: "codex", quotas: {} })).toBeNull();
});
test("the key's own USD limits become one entry", () => {
  expect(personalLimit({ dailySpentUsd: 1.25, dailyLimitUsd: 5, weeklySpentUsd: 8, weeklyLimitUsd: 20, dailyResetAtIso: "2026-12-16T04:34:26.739Z" })).toEqual({ limit_id: "omniroute-key", limit_name: "API key spend", primary: { used_percent: 25, window_minutes: 1440, resets_at: 1797395666 }, secondary: { used_percent: 40, window_minutes: 10080, resets_at: null }, spend: { amount: 1.25, currency: "USD" } });
  expect(personalLimit({})).toBeNull(); expect(personalLimit(undefined)).toBeNull();
});
test("a refusal is told apart from an empty answer", () => { expect(usageRefusal({ allowed: false, error: { message: "allowUsageCommand is off" } })).toBe("allowUsageCommand is off"); expect(usageRefusal({ allowed: false })).toContain("may not read its own usage"); expect(usageRefusal({ allowed: true })).toBeNull(); });
test("parseUsage puts the key's spend first and lists each connection once", () => {
  const report = parseUsage({ allowed: true, personal: { dailySpentUsd: 1, dailyLimitUsd: 4 }, provider: { connectionId: "c1", provider: "claude", quotas: { fiveHour: { usedPercent: 50 } } }, providers: [{ connectionId: "c1", provider: "claude", quotas: { fiveHour: { usedPercent: 50 } } }, { connectionId: "c2", provider: "codex", quotas: { weekly: { usedPercent: 10 } } }] });
  expect(report.provider).toBe("omniroute"); expect(report.limits.map((l) => l.limit_name)).toEqual(["API key spend", "claude", "codex"]);
});
test("an answer with nothing learned yet is an empty report, not a throw", () => { expect(parseUsage({ allowed: true, provider: null, providers: [] })).toEqual({ provider: "omniroute", limits: [] }); expect(parseUsage(null)).toEqual({ provider: "omniroute", limits: [] }); });
