import { describe, expect, it } from "vitest";
import { buildKstTimestamp } from "@/lib/time/format";
import { resolveDefaultClockOut } from "./adjust-defaults";

const BUSINESS_DATE = "2026-12-08";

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
  describe("넘겨받은 퇴근 시각이 없을 때 (기본 다음 날 01:00)", () => {
    it("같은 날 저녁이면 현재 시각으로 채운다", () => {
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: null,
          now: kst("2026-12-08", "23:40:00"),
        }),
      ).toEqual({ hhmm: "23:40", nextDay: false });
    });

    it("자정을 넘긴 00:30이면 다음 날 00:30으로 채운다", () => {
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: null,
          now: kst("2026-12-09", "00:30:00"),
        }),
      ).toEqual({ hhmm: "00:30", nextDay: true });
    });

    it("정확히 01:00이면 기본값을 그대로 쓴다", () => {
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: null,
          now: kst("2026-12-09", "01:00:00"),
        }),
      ).toEqual({ hhmm: "01:00", nextDay: true });
    });

    it("00:59:59에는 초를 버린 00:59로 채운다", () => {
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: null,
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
          now: kst("2026-12-09", "00:10:00"),
        }),
      ).toEqual({ hhmm: "23:30", nextDay: false });
    });

    it("아직 오지 않은 근무 예정 종료 시각이면 현재 시각으로 채운다", () => {
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: scheduledEnd,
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
          now: kst("2026-12-09", "01:20:00"),
        }),
      ).toEqual({ hhmm: "01:20", nextDay: true });
      expect(
        resolveDefaultClockOut({
          businessDate: BUSINESS_DATE,
          existingClockOutAt: overnightEnd,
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
        now: kst("2026-12-07", "20:00:00"),
      }),
    ).toEqual({ hhmm: "01:00", nextDay: true });
  });

  it("현재 시각이 올바르지 않으면 기본값을 그대로 둔다", () => {
    expect(
      resolveDefaultClockOut({
        businessDate: BUSINESS_DATE,
        existingClockOutAt: null,
        now: new Date(Number.NaN),
      }),
    ).toEqual({ hhmm: "01:00", nextDay: true });
  });
});
