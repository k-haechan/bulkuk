import { describe, expect, it, vi } from "vitest";
import {
  VOIDED_ATTENDANCE_PAGE_SIZE,
  loadVoidedAttendancePage,
  parseVoidedPage,
  type VoidedAttendanceRow,
} from "./voided-attendance";

type Client = Parameters<typeof loadVoidedAttendancePage>[0]["client"];

interface PageResponse {
  data: VoidedAttendanceRow[] | null;
  error: { message: string } | null;
  count: number | null;
}

/** 쿼리 빌더 호출을 순서대로 적어 두는 가짜 세션 클라이언트. `range` 호출마다 다음 응답을 준다. */
function createFakeClient(responses: PageResponse[]) {
  const calls: unknown[][] = [];
  const from = vi.fn((table: string) => {
    calls.push(["from", table]);
    const builder: Record<string, (...args: unknown[]) => unknown> = {};
    for (const method of ["select", "eq", "is", "lt", "not", "order"]) {
      builder[method] = (...args: unknown[]) => {
        calls.push([method, ...args]);
        return builder;
      };
    }
    builder.range = (...args: unknown[]) => {
      calls.push(["range", ...args]);
      const next = responses.shift();
      if (!next) throw new Error("unexpected extra query");
      return Promise.resolve(next);
    };
    return builder;
  });
  return { client: { from } as unknown as Client, from, calls };
}

function row(id: string, businessDate: string): VoidedAttendanceRow {
  return {
    id,
    profile_id: "p-kim",
    business_date: businessDate,
    clock_in_at: `${businessDate}T08:00:00Z`,
    clock_out_at: null,
    break_minutes: null,
    adjusted_by: "p-owner",
    adjustment_reason: "매장 휴무 · 미근무 오작동",
  };
}

const BASE = {
  storeId: "store-1",
  todayBusinessDate: "2026-12-13",
  excludedProfileIds: ["p-owner"],
  dependenciesLoaded: true,
};

describe("parseVoidedPage", () => {
  it.each([
    [undefined, 1],
    ["", 1],
    ["1", 1],
    ["3", 3],
    ["0", 1],
    ["-2", 1],
    ["2.5", 1],
    ["abc", 1],
    ["1e3", 1],
    ["12345678", 1],
    [["4", "9"], 4],
  ])("reads %j as page %i", (raw, expected) => {
    expect(parseVoidedPage(raw)).toBe(expected);
  });
});

describe("loadVoidedAttendancePage", () => {
  it("does not query at all for a CREW session", async () => {
    const fake = createFakeClient([]);

    const result = await loadVoidedAttendancePage({
      ...BASE,
      client: fake.client,
      role: "CREW",
      page: 1,
    });

    expect(result).toEqual({ ok: true, rows: [], total: 0, page: 1, pageCount: 0 });
    expect(fake.from).not.toHaveBeenCalled();
  });

  it.each(["OWNER", "MANAGER"] as const)(
    "reports a failure without querying for %s when the profile or confirmed-month lookup failed",
    async (role) => {
      const fake = createFakeClient([]);

      const result = await loadVoidedAttendancePage({
        ...BASE,
        dependenciesLoaded: false,
        client: fake.client,
        role,
        page: 1,
      });

      expect(result).toEqual({ ok: false });
      expect(fake.from).not.toHaveBeenCalled();
    },
  );

  it("keeps the list empty, not failed, for a CREW session even when those lookups failed", async () => {
    const fake = createFakeClient([]);

    const result = await loadVoidedAttendancePage({
      ...BASE,
      dependenciesLoaded: false,
      client: fake.client,
      role: "CREW",
      page: 1,
    });

    expect(result).toEqual({ ok: true, rows: [], total: 0, page: 1, pageCount: 0 });
    expect(fake.from).not.toHaveBeenCalled();
  });

  it.each(["OWNER", "MANAGER"] as const)(
    "reads the store's VOID rows of past business dates for %s, without a date window, in a stable order",
    async (role) => {
      const rows = [row("att-2", "2026-12-01"), row("att-1", "2026-12-01")];
      const fake = createFakeClient([{ data: rows, error: null, count: 2 }]);

      const result = await loadVoidedAttendancePage({
        ...BASE,
        client: fake.client,
        role,
        page: 1,
      });

      expect(result).toEqual({ ok: true, rows, total: 2, page: 1, pageCount: 1 });
      expect(fake.calls).toEqual([
        ["from", "attendance_logs"],
        [
          "select",
          "id, profile_id, business_date, clock_in_at, clock_out_at, break_minutes, adjusted_by, adjustment_reason",
          { count: "exact" },
        ],
        ["eq", "store_id", "store-1"],
        ["is", "operation_id", null],
        ["eq", "no_open_resolution", "VOID"],
        // 지난 영업일 전체가 대상이다. 며칠 전까지라는 하한(gte)은 없다.
        ["lt", "business_date", "2026-12-13"],
        ["not", "profile_id", "in", "(p-owner)"],
        ["order", "business_date", { ascending: false }],
        ["order", "id", { ascending: false }],
        ["range", 0, VOIDED_ATTENDANCE_PAGE_SIZE - 1],
      ]);
    },
  );

  it("reads the requested page by offset and reports the total across pages", async () => {
    const rows = [row("att-31", "2026-08-02")];
    const fake = createFakeClient([{ data: rows, error: null, count: 65 }]);

    const result = await loadVoidedAttendancePage({
      ...BASE,
      client: fake.client,
      role: "OWNER",
      page: 2,
    });

    expect(result).toEqual({ ok: true, rows, total: 65, page: 2, pageCount: 3 });
    expect(fake.calls.at(-1)).toEqual(["range", 30, 59]);
  });

  it("skips the profile filter when there is no profile to exclude", async () => {
    const fake = createFakeClient([{ data: [], error: null, count: 0 }]);

    const result = await loadVoidedAttendancePage({
      ...BASE,
      excludedProfileIds: [],
      client: fake.client,
      role: "MANAGER",
      page: 1,
    });

    expect(result).toEqual({ ok: true, rows: [], total: 0, page: 1, pageCount: 0 });
    expect(fake.calls.some(([method]) => method === "not")).toBe(false);
  });

  it("reports a failed first page as a failure, not as an empty list", async () => {
    const fake = createFakeClient([
      { data: null, error: { message: "boom" }, count: null },
    ]);

    const result = await loadVoidedAttendancePage({
      ...BASE,
      client: fake.client,
      role: "OWNER",
      page: 1,
    });

    expect(result).toEqual({ ok: false });
    expect(fake.from).toHaveBeenCalledTimes(1);
  });

  it("falls back to the last page when the requested page is past the end", async () => {
    // 2페이지의 마지막 기록을 복구한 뒤 같은 주소를 다시 읽으면 30건(1페이지)만 남아 있다.
    const lastPageRows = [row("att-1", "2026-12-01")];
    const fake = createFakeClient([
      { data: [], error: null, count: 30 },
      { data: lastPageRows, error: null, count: 30 },
    ]);

    const result = await loadVoidedAttendancePage({
      ...BASE,
      client: fake.client,
      role: "OWNER",
      page: 2,
    });

    expect(result).toEqual({
      ok: true,
      rows: lastPageRows,
      total: 30,
      page: 1,
      pageCount: 1,
    });
    expect(fake.calls.filter(([method]) => method === "range")).toEqual([
      ["range", 30, 59],
      ["range", 0, 29],
    ]);
  });

  it("retries once from the first page when a later page fails, then reports a failure", async () => {
    const firstPageRows = [row("att-9", "2026-12-05")];
    const recovered = createFakeClient([
      { data: null, error: { message: "range not satisfiable" }, count: null },
      { data: firstPageRows, error: null, count: 1 },
    ]);
    expect(
      await loadVoidedAttendancePage({
        ...BASE,
        client: recovered.client,
        role: "OWNER",
        page: 7,
      }),
    ).toEqual({ ok: true, rows: firstPageRows, total: 1, page: 1, pageCount: 1 });

    const stillFailing = createFakeClient([
      { data: null, error: { message: "boom" }, count: null },
      { data: null, error: { message: "boom" }, count: null },
    ]);
    expect(
      await loadVoidedAttendancePage({
        ...BASE,
        client: stillFailing.client,
        role: "OWNER",
        page: 7,
      }),
    ).toEqual({ ok: false });
    // 두 번을 넘겨 다시 읽지 않는다.
    expect(stillFailing.from).toHaveBeenCalledTimes(2);
  });
});
