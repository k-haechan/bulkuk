import { describe, expect, it } from "vitest";
import { BOT_ACTION_DEFINITIONS } from "./actions";
import { parseBotParams } from "./params";

const TODAY = "2026-12-13";
const logs = BOT_ACTION_DEFINITIONS["attendance.list_logs"];
const shifts = BOT_ACTION_DEFINITIONS["attendance.list_shifts"];
const handovers = BOT_ACTION_DEFINITIONS["operations.search_handovers"];
const inquiries = BOT_ACTION_DEFINITIONS["support.list_inquiries"];
const diagnostics = BOT_ACTION_DEFINITIONS["support.get_diagnostics"];

describe("parseBotParams", () => {
  it("applies the default window and limit when params are omitted", () => {
    expect(parseBotParams(logs, undefined, TODAY)).toEqual({
      ok: true,
      rpcArgs: { p_from: "2026-12-07", p_to: "2026-12-13", p_limit: 20 },
      applied: { from_date: "2026-12-07", to_date: "2026-12-13", limit: 20 },
    });
    // 근무 일정은 앞으로 7일의 근무 예정자까지 기본으로 포함한다.
    expect(parseBotParams(shifts, {}, TODAY)).toMatchObject({
      rpcArgs: { p_from: "2026-12-07", p_to: "2026-12-20" },
    });
    expect(parseBotParams(handovers, null, TODAY)).toMatchObject({
      rpcArgs: { p_from: "2026-09-15", p_to: "2026-12-13", p_keyword: null },
    });
  });

  it("anchors a single bound with the default width", () => {
    expect(
      parseBotParams(logs, { from_date: "2026-11-01" }, TODAY),
    ).toMatchObject({ rpcArgs: { p_from: "2026-11-01", p_to: "2026-11-07" } });
    expect(
      parseBotParams(logs, { to_date: "2026-11-30" }, TODAY),
    ).toMatchObject({ rpcArgs: { p_from: "2026-11-24", p_to: "2026-11-30" } });
  });

  it("accepts a 93-day inclusive window and rejects anything wider or reversed", () => {
    expect(
      parseBotParams(logs, { from_date: "2026-09-01", to_date: "2026-12-02" }, TODAY)
        .ok,
    ).toBe(true);
    expect(
      parseBotParams(logs, { from_date: "2026-09-01", to_date: "2026-12-03" }, TODAY),
    ).toEqual({ ok: false, field: "to_date" });
    expect(
      parseBotParams(logs, { from_date: "2026-12-10", to_date: "2026-12-09" }, TODAY),
    ).toEqual({ ok: false, field: "to_date" });
  });

  it("rejects dates that are not real calendar dates or not strings", () => {
    for (const value of [
      "2026-02-30",
      "2026-13-01",
      "2026-1-1",
      "20261201",
      "2026-12-01T00:00:00Z",
      "2026-12-01'; DROP TABLE stores;--",
      20261201,
      true,
      {},
    ]) {
      expect(parseBotParams(logs, { from_date: value }, TODAY), String(value)).toEqual({
        ok: false,
        field: "from_date",
      });
    }
  });

  it("accepts limit 1..100 and rejects everything else", () => {
    expect(parseBotParams(logs, { limit: 1 }, TODAY)).toMatchObject({
      rpcArgs: { p_limit: 1 },
    });
    expect(parseBotParams(logs, { limit: 100 }, TODAY)).toMatchObject({
      rpcArgs: { p_limit: 100 },
    });
    for (const value of [0, -1, 101, 1.5, "20", Number.NaN, Infinity, [20]]) {
      expect(parseBotParams(logs, { limit: value }, TODAY), String(value)).toEqual({
        ok: false,
        field: "limit",
      });
    }
  });

  it("rejects parameters the action does not accept", () => {
    expect(parseBotParams(logs, { keyword: "GPS" }, TODAY)).toEqual({
      ok: false,
      field: "keyword",
    });
    for (const key of ["store_id", "sql", "select", "table", "p_store_id"]) {
      expect(parseBotParams(inquiries, { [key]: "x" }, TODAY)).toEqual({
        ok: false,
        field: key,
      });
    }
    expect(parseBotParams(diagnostics, { limit: 1 }, TODAY)).toEqual({
      ok: false,
      field: "limit",
    });
    expect(parseBotParams(logs, [], TODAY)).toEqual({ ok: false, field: "params" });
    expect(parseBotParams(logs, "x", TODAY)).toEqual({ ok: false, field: "params" });
  });

  it("sends no arguments for the diagnostics action", () => {
    expect(parseBotParams(diagnostics, {}, TODAY)).toEqual({
      ok: true,
      rpcArgs: {},
      applied: {},
    });
  });

  it("trims the keyword and rejects empty, long or control-character keywords", () => {
    expect(parseBotParams(handovers, { keyword: "  CO2 100%  " }, TODAY)).toMatchObject({
      rpcArgs: { p_keyword: "CO2 100%" },
      applied: { keyword: "CO2 100%" },
    });
    for (const value of ["", "   ", "가".repeat(51), "a\nb", "a\u0000b", 5, ["a"]]) {
      expect(parseBotParams(handovers, { keyword: value }, TODAY), String(value)).toEqual({
        ok: false,
        field: "keyword",
      });
    }
  });

  it("accepts only the inquiry enums for category and status", () => {
    expect(
      parseBotParams(inquiries, { category: "BUG", status: "OPEN" }, TODAY),
    ).toMatchObject({
      rpcArgs: { p_category: "BUG", p_status: "OPEN", p_keyword: null },
      applied: { category: "BUG", status: "OPEN" },
    });
    expect(parseBotParams(inquiries, {}, TODAY)).toMatchObject({
      rpcArgs: { p_category: null, p_status: null },
    });
    expect(parseBotParams(inquiries, { category: "bug" }, TODAY)).toEqual({
      ok: false,
      field: "category",
    });
    expect(parseBotParams(inquiries, { status: "CLOSED" }, TODAY)).toEqual({
      ok: false,
      field: "status",
    });
  });
});
