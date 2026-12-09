import { describe, expect, it } from "vitest";
import {
  buildBreakMinutesMap,
  resolveEffectiveBreakDefault,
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
