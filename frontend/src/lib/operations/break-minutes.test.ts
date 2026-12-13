import { describe, expect, it } from "vitest";
import {
  buildBreakMinutesMap,
  resolveEffectiveBreakDefault,
  validateBreakMinutesMap,
  type BreakMapAttendance,
  type BreakMinutesRow,
  type StaffBreakDefault,
} from "./break-minutes";

function row(overrides: Partial<BreakMinutesRow> = {}): BreakMinutesRow {
  return {
    staffName: "크루1",
    profileId: "profile-1",
    attendanceId: "att-1",
    payType: "HOURLY",
    clockInAt: "2026-12-08T08:00:00.000Z",
    clockOutAt: "2026-12-08T16:00:00.000Z",
    ...overrides,
  };
}

describe("buildBreakMinutesMap", () => {
  it("sends nothing for rows the user did not edit so the server keeps its own default (H-1)", () => {
    // Arrange: prefill on screen may be wrong, but nothing was typed
    const rows = [row(), row({ profileId: "profile-2", attendanceId: "att-2" })];

    // Act
    const result = buildBreakMinutesMap({
      rows,
      breakInputs: {},
      selfCoveredProfileId: null,
    });

    // Assert
    expect(result).toEqual({ ok: true, map: {} });
  });

  it("sends only the rows the user edited, keyed by attendance id", () => {
    const rows = [row(), row({ profileId: "profile-2", attendanceId: "att-2" })];

    const result = buildBreakMinutesMap({
      rows,
      breakInputs: { "att-2": "45" },
      selfCoveredProfileId: null,
    });

    expect(result).toEqual({ ok: true, map: { "att-2": 45 } });
  });

  it("keeps an explicit 0 the user typed", () => {
    const result = buildBreakMinutesMap({
      rows: [row()],
      breakInputs: { "att-1": "0" },
      selfCoveredProfileId: null,
    });

    expect(result).toEqual({ ok: true, map: { "att-1": 0 } });
  });

  it("ignores edits on monthly staff and on rows without a completed attendance", () => {
    const rows = [
      row({ payType: "MONTHLY" }),
      row({ profileId: "profile-2", attendanceId: "att-2", clockOutAt: null }),
      row({ profileId: "profile-3", attendanceId: null, clockInAt: null, clockOutAt: null }),
    ];

    const result = buildBreakMinutesMap({
      rows,
      breakInputs: { "att-1": "30", "att-2": "30", "profile-3": "30" },
      selfCoveredProfileId: null,
    });

    expect(result).toEqual({ ok: true, map: {} });
  });

  it("includes the actor's own unclosed row when they clock out together with the close", () => {
    const rows = [row({ profileId: "actor", attendanceId: "att-self", clockOutAt: null })];

    const result = buildBreakMinutesMap({
      rows,
      breakInputs: { "att-self": "60" },
      selfCoveredProfileId: "actor",
    });

    expect(result).toEqual({ ok: true, map: { "att-self": 60 } });
  });

  it.each(["", "  ", "-5", "12.5", "abc"])(
    "rejects an edited value that is not a non-negative integer (%j)",
    (raw) => {
      const result = buildBreakMinutesMap({
        rows: [row()],
        breakInputs: { "att-1": raw },
        selfCoveredProfileId: null,
      });

      expect(result).toEqual({ ok: false, staffName: "크루1" });
    },
  );
});

describe("resolveEffectiveBreakDefault", () => {
  const defaults: StaffBreakDefault[] = [
    {
      profileId: "profile-1",
      effectiveFrom: "2026-10-01",
      payType: "HOURLY",
      defaultBreakMinutes: 30,
    },
    {
      profileId: "profile-1",
      effectiveFrom: "2026-11-15",
      payType: "HOURLY",
      defaultBreakMinutes: 45,
    },
    {
      profileId: "profile-2",
      effectiveFrom: "2026-10-01",
      payType: "MONTHLY",
      defaultBreakMinutes: 0,
    },
  ];

  it("picks the latest term effective on or before the business date", () => {
    expect(
      resolveEffectiveBreakDefault(defaults, "profile-1", "2026-11-14"),
    ).toMatchObject({ defaultBreakMinutes: 30 });
    expect(
      resolveEffectiveBreakDefault(defaults, "profile-1", "2026-11-15"),
    ).toMatchObject({ defaultBreakMinutes: 45 });
  });

  it("does not depend on the order of the input rows", () => {
    const reversed = [...defaults].reverse();

    expect(
      resolveEffectiveBreakDefault(reversed, "profile-1", "2026-12-01"),
    ).toMatchObject({ defaultBreakMinutes: 45 });
  });

  it("returns null when no term is effective yet or the profile is unknown", () => {
    expect(
      resolveEffectiveBreakDefault(defaults, "profile-1", "2026-09-30"),
    ).toBeNull();
    expect(
      resolveEffectiveBreakDefault(defaults, "profile-9", "2026-12-01"),
    ).toBeNull();
  });
});

// GitHub Issue #47: closeStoreAction checks the break map before close_store sees it.
describe("validateBreakMinutesMap", () => {
  // 17:00 ~ 23:00 KST = 360 minutes of work.
  const kim: BreakMapAttendance = {
    attendanceId: "att-kim",
    profileId: "p-kim",
    staffName: "김크루",
    clockInAt: "2026-12-08T08:00:00.000Z",
    clockOutAt: "2026-12-08T14:00:00.000Z",
  };
  // The manager who clocks out together with the close: no clock-out yet.
  const manager: BreakMapAttendance = {
    attendanceId: "att-mgr",
    profileId: "p-mgr",
    staffName: "이매니저",
    clockInAt: "2026-12-08T08:00:00.000Z",
    clockOutAt: null,
  };

  it("passes integers within the work time through unchanged, keyed by attendance or profile id", () => {
    expect(
      validateBreakMinutesMap({ "att-kim": 0, "p-mgr": 30 }, [kim, manager]),
    ).toEqual({ ok: true, map: { "att-kim": 0, "p-mgr": 30 } });
    expect(validateBreakMinutesMap({ "att-kim": 360 }, [kim])).toEqual({
      ok: true,
      map: { "att-kim": 360 },
    });
  });

  it("treats a missing map as empty", () => {
    expect(validateBreakMinutesMap(undefined, [kim])).toEqual({ ok: true, map: {} });
    expect(validateBreakMinutesMap(null, null)).toEqual({ ok: true, map: {} });
    expect(validateBreakMinutesMap({}, [kim])).toEqual({ ok: true, map: {} });
  });

  it.each([
    ["a fraction", 30.5],
    ["a negative number", -1],
    ["a numeric string", "30"],
    ["text", "abc"],
    ["null", null],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["a boolean", true],
    ["an object", { minutes: 30 }],
    ["more than a PostgreSQL integer holds", 2_147_483_648],
  ])("rejects %s and names the staff member", (_label, value) => {
    const result = validateBreakMinutesMap({ "att-kim": value }, [kim]);

    expect(result).toEqual({
      ok: false,
      code: "INVALID_BREAK_MINUTES",
      message: "김크루님의 휴게시간은 0 이상의 정수(분)로 입력해 주세요.",
    });
  });

  it("rejects a break longer than that attendance's work time, with both numbers", () => {
    expect(validateBreakMinutesMap({ "p-kim": 361 }, [kim])).toEqual({
      ok: false,
      code: "INVALID_BREAK_MINUTES",
      message: "김크루님의 휴게시간(361분)은 근무시간(360분)을 넘을 수 없습니다.",
    });
  });

  it("leaves the upper bound of a row without a clock-out to the RPC", () => {
    expect(validateBreakMinutesMap({ "att-mgr": 900 }, [manager])).toEqual({
      ok: true,
      map: { "att-mgr": 900 },
    });
  });

  it("checks only integer and sign when the day's attendance could not be read", () => {
    expect(validateBreakMinutesMap({ "att-kim": 900 }, null)).toEqual({
      ok: true,
      map: { "att-kim": 900 },
    });
    expect(validateBreakMinutesMap({ "att-kim": 1.5 }, null)).toEqual({
      ok: false,
      code: "INVALID_BREAK_MINUTES",
      message: "휴게시간은 0 이상의 정수(분)로 입력해 주세요.",
    });
  });

  it("keeps a key that matches no attendance, as the RPC ignores it", () => {
    expect(validateBreakMinutesMap({ unknown: 10 }, [kim])).toEqual({
      ok: true,
      map: { unknown: 10 },
    });
  });

  it.each([
    ["an array", [30]],
    ["a string", "att-kim=30"],
    ["a number", 30],
  ])("rejects %s in place of the map", (_label, raw) => {
    const result = validateBreakMinutesMap(raw, [kim]);

    expect(result.ok).toBe(false);
  });
});
