import { describe, expect, it } from "vitest";
import { buildKstTimestamp } from "@/lib/time/format";
import type { ShiftTimeDefaults } from "@/lib/shifts/time-range";
import { resolveDefaultClockIn, resolveDefaultClockOut } from "./adjust-defaults";

/** 화요일. */
const BUSINESS_DATE = "2026-12-08";
/** 토요일. */
const WEEKEND_DATE = "2026-12-12";

/** 평일·주말 모두 퇴근 기본이 다음 날 01:00인 매장 설정. */
const UNTIL_1AM: ShiftTimeDefaults = {
  weekday: { startMin: 17 * 60, endMin: 25 * 60 },
  weekend: { startMin: 17 * 60, endMin: 25 * 60 },
};

/** 사장이 고친 매장 설정: 평일 16:30~22:30, 주말 15:00~익일 02:00. */
const STORE_DEFAULTS: ShiftTimeDefaults = {
  weekday: { startMin: 16 * 60 + 30, endMin: 22 * 60 + 30 },
  weekend: { startMin: 15 * 60, endMin: 26 * 60 },
};

/** KST 벽시계 시각을 Date로 만든다. */
function kst(date: string, hhmmss: string): Date {
  return new Date(`${date}T${hhmmss}+09:00`);
}

function toIso(result: { hhmm: string; nextDay: boolean }): string {
  const iso = buildKstTimestamp(BUSINESS_DATE, result.hhmm, result.nextDay);
  if (!iso) throw new Error("invalid default");
  return iso;
}

describe("resolveDefaultClockOut", () => {
  describe("넘겨받은 퇴근 시각이 없을 때 (매장 기본 퇴근이 다음 날 01:00)", () => {
    it("같은 날 저녁이면 현재 시각으로 채운다", () => {
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: null,
          shiftTimeDefaults: UNTIL_1AM,
          now: kst("2026-12-08", "23:40:00"),
        }),
      ).toEqual({ hhmm: "23:40", nextDay: false });
    });

    it("자정을 넘긴 00:30이면 다음 날 00:30으로 채운다", () => {
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: null,
          shiftTimeDefaults: UNTIL_1AM,
          now: kst("2026-12-09", "00:30:00"),
        }),
      ).toEqual({ hhmm: "00:30", nextDay: true });
    });

    it("정확히 01:00이면 기본값을 그대로 쓴다", () => {
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: null,
          shiftTimeDefaults: UNTIL_1AM,
          now: kst("2026-12-09", "01:00:00"),
        }),
      ).toEqual({ hhmm: "01:00", nextDay: true });
    });

    it("00:59:59에는 초를 버린 00:59로 채운다", () => {
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: null,
          shiftTimeDefaults: UNTIL_1AM,
          now: kst("2026-12-09", "00:59:59"),
        }),
      ).toEqual({ hhmm: "00:59", nextDay: true });
    });

    it("기본값을 이미 지났으면(다음 날 오전, 며칠 뒤) 기본값을 그대로 쓴다", () => {
      for (const now of [
        kst("2026-12-09", "02:15:00"),
        kst("2026-12-09", "09:00:00"),
        kst("2026-12-20", "14:00:00"),
      ]) {
        expect(
          resolveDefaultClockOut({
            businessDate: BUSINESS_DATE,
            existingClockOutAt: null,
            shiftTimeDefaults: UNTIL_1AM,
            now,
          }),
        ).toEqual({ hhmm: "01:00", nextDay: true });
      }
    });
  });

  describe("넘겨받은 시각이 있을 때 (기존 퇴근 기록·근무 예정 종료 시각)", () => {
    const scheduledEnd = kst("2026-12-08", "23:30:00").toISOString();

    it("이미 지난 시각이면 그대로 쓴다", () => {
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: scheduledEnd,
          shiftTimeDefaults: UNTIL_1AM,
          now: kst("2026-12-09", "00:10:00"),
        }),
      ).toEqual({ hhmm: "23:30", nextDay: false });
    });

    it("아직 오지 않은 근무 예정 종료 시각이면 현재 시각으로 채운다", () => {
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: scheduledEnd,
          shiftTimeDefaults: UNTIL_1AM,
          now: kst("2026-12-08", "22:05:42"),
        }),
      ).toEqual({ hhmm: "22:05", nextDay: false });
    });

    it("자정을 넘긴 예정 종료 시각도 같은 규칙을 따른다", () => {
      const overnightEnd = kst("2026-12-09", "02:00:00").toISOString();
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: overnightEnd,
          shiftTimeDefaults: UNTIL_1AM,
          now: kst("2026-12-09", "01:20:00"),
        }),
      ).toEqual({ hhmm: "01:20", nextDay: true });
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: overnightEnd,
          shiftTimeDefaults: UNTIL_1AM,
          now: kst("2026-12-09", "02:00:30"),
        }),
      ).toEqual({ hhmm: "02:00", nextDay: true });
    });
  });

  it("채운 기본값은 어떤 경우에도 현재 시각보다 늦지 않다", () => {
    const candidates = [
      null,
      kst("2026-12-08", "23:30:00").toISOString(),
      kst("2026-12-09", "03:00:00").toISOString(),
    ];
    const nows = [
      kst("2026-12-08", "06:00:00"),
      kst("2026-12-08", "17:00:01"),
      kst("2026-12-08", "23:59:59"),
      kst("2026-12-09", "00:00:00"),
      kst("2026-12-09", "00:59:59"),
      kst("2026-12-09", "05:59:59"),
    ];
    for (const existingClockOutAt of candidates) {
      for (const now of nows) {
        const result = resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt,
          shiftTimeDefaults: UNTIL_1AM,
          now,
        });
        expect(new Date(toIso(result)).getTime()).toBeLessThanOrEqual(
          now.getTime(),
        );
      }
    }
  });

  it("영업일이 아직 시작하지 않았으면 바꿔 채울 값이 없어 기본값을 그대로 둔다", () => {
    expect(
      resolveDefaultClockOut({
        businessDate: BUSINESS_DATE,
        existingClockOutAt: null,
        shiftTimeDefaults: UNTIL_1AM,
        now: kst("2026-12-07", "20:00:00"),
      }),
    ).toEqual({ hhmm: "01:00", nextDay: true });
  });

  it("현재 시각이 올바르지 않으면 기본값을 그대로 둔다", () => {
    expect(
      resolveDefaultClockOut({
        businessDate: BUSINESS_DATE,
        existingClockOutAt: null,
        shiftTimeDefaults: UNTIL_1AM,
        now: new Date(Number.NaN),
      }),
    ).toEqual({ hhmm: "01:00", nextDay: true });
  });
});

// GitHub Issue #47 · ADR-0021: 근무 등록 화면과 같은 매장 기본 근무 시간을 쓴다.
describe("매장 기본 근무 시간으로 채우는 기본값", () => {
  const LONG_AFTER = kst("2026-12-20", "14:00:00");

  it("출근 기록이 없으면 그 영업일(평일·주말)의 매장 기본 출근 시각을 채운다", () => {
    expect(
      resolveDefaultClockIn({
        businessDate: BUSINESS_DATE,
        existingClockInAt: null,
        shiftTimeDefaults: STORE_DEFAULTS,
      }),
    ).toEqual({ hhmm: "16:30", nextDay: false });
    expect(
      resolveDefaultClockIn({
        businessDate: WEEKEND_DATE,
        existingClockInAt: null,
        shiftTimeDefaults: STORE_DEFAULTS,
      }),
    ).toEqual({ hhmm: "15:00", nextDay: false });
  });

  it("출근 기록이나 근무 예정 시작 시각이 있으면 매장 기본값보다 그 값을 쓴다", () => {
    expect(
      resolveDefaultClockIn({
        businessDate: BUSINESS_DATE,
        existingClockInAt: kst("2026-12-08", "18:07:00").toISOString(),
        shiftTimeDefaults: STORE_DEFAULTS,
      }),
    ).toEqual({ hhmm: "18:07", nextDay: false });
    expect(
      resolveDefaultClockIn({
        businessDate: BUSINESS_DATE,
        existingClockInAt: kst("2026-12-09", "00:20:00").toISOString(),
        shiftTimeDefaults: STORE_DEFAULTS,
      }),
    ).toEqual({ hhmm: "00:20", nextDay: true });
  });

  it("퇴근 기록이 없으면 평일은 평일, 주말은 주말 기본 퇴근 시각을 채운다", () => {
    expect(
      resolveDefaultClockOut({
        businessDate: BUSINESS_DATE,
        existingClockOutAt: null,
        shiftTimeDefaults: STORE_DEFAULTS,
        now: LONG_AFTER,
      }),
    ).toEqual({ hhmm: "22:30", nextDay: false });
    expect(
      resolveDefaultClockOut({
        businessDate: WEEKEND_DATE,
        existingClockOutAt: null,
        shiftTimeDefaults: STORE_DEFAULTS,
        now: LONG_AFTER,
      }),
    ).toEqual({ hhmm: "02:00", nextDay: true });
  });

  it("퇴근 기록이 있으면 매장 기본값보다 그 값을 쓴다", () => {
    expect(
      resolveDefaultClockOut({
        businessDate: BUSINESS_DATE,
        existingClockOutAt: kst("2026-12-08", "21:10:00").toISOString(),
        shiftTimeDefaults: STORE_DEFAULTS,
        now: LONG_AFTER,
      }),
    ).toEqual({ hhmm: "21:10", nextDay: false });
  });

  it("기록된 출근이 매장 기본 퇴근 시각보다 늦거나 같으면 다음 날 01:00을 채운다", () => {
    // 평일 기본 퇴근 22:30, 실제 출근 22:45 → 22:30을 채우면 퇴근이 출근보다 빠르다.
    for (const clockIn of ["22:45:00", "22:30:00"]) {
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: null,
          existingClockInAt: kst("2026-12-08", clockIn).toISOString(),
          shiftTimeDefaults: STORE_DEFAULTS,
          now: LONG_AFTER,
        }),
      ).toEqual({ hhmm: "01:00", nextDay: true });
    }
  });

  it("기록된 출근이 매장 기본 퇴근 시각보다 이르면 매장 기본값을 쓴다", () => {
    expect(
      resolveDefaultClockOut({
        businessDate: BUSINESS_DATE,
        existingClockOutAt: null,
        existingClockInAt: kst("2026-12-08", "17:02:00").toISOString(),
        shiftTimeDefaults: STORE_DEFAULTS,
        now: LONG_AFTER,
      }),
    ).toEqual({ hhmm: "22:30", nextDay: false });
  });

  it("매장 기본 퇴근 시각이 아직 오지 않았으면 현재 시각으로 채운다", () => {
    expect(
      resolveDefaultClockOut({
        businessDate: BUSINESS_DATE,
        existingClockOutAt: null,
        existingClockInAt: kst("2026-12-08", "17:02:00").toISOString(),
        shiftTimeDefaults: STORE_DEFAULTS,
        now: kst("2026-12-08", "21:15:30"),
      }),
    ).toEqual({ hhmm: "21:15", nextDay: false });
  });
});
