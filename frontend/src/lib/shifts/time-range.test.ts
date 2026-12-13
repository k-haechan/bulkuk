import { describe, expect, it } from "vitest";
import {
  businessMinutesToIso,
  defaultRangeForDate,
  FALLBACK_SHIFT_TIME_DEFAULTS,
  formatBusinessMinutes,
  formatMinuteRange,
  isoToBusinessMinutes,
  isValidDefaultRange,
  isWeekendBusinessDate,
  moveRangeThumb,
  resolveSliderAxis,
  toShiftTimeDefaults,
} from "./time-range";

describe("isoToBusinessMinutes / businessMinutesToIso", () => {
  it("영업일 0시(KST)부터 지난 분으로 바꾼다", () => {
    // 2026-12-10 17:00 KST
    expect(isoToBusinessMinutes("2026-12-10T08:00:00.000Z", "2026-12-10")).toBe(1020);
  });

  it("자정을 넘긴 시각은 1440 이상이 된다", () => {
    // 2026-12-11 01:10 KST
    expect(isoToBusinessMinutes("2026-12-10T16:10:00+00:00", "2026-12-10")).toBe(1510);
  });

  it("잘못된 입력은 null", () => {
    expect(isoToBusinessMinutes("nope", "2026-12-10")).toBeNull();
    expect(isoToBusinessMinutes("2026-12-10T08:00:00.000Z", "12/10")).toBeNull();
  });

  it("분을 다시 같은 시각의 ISO로 바꾼다", () => {
    expect(businessMinutesToIso("2026-12-10", 1020)).toBe("2026-12-10T08:00:00.000Z");
    expect(businessMinutesToIso("2026-12-10", 1510)).toBe("2026-12-10T16:10:00.000Z");
  });

  it("월말·연말을 넘겨도 날짜가 이어진다", () => {
    // 2026-12-31 익일 01:00 KST = 2027-01-01 01:00 KST
    expect(businessMinutesToIso("2026-12-31", 1500)).toBe("2026-12-31T16:00:00.000Z");
  });

  it("잘못된 영업일은 null", () => {
    expect(businessMinutesToIso("2026-13-40x", 1020)).toBeNull();
  });
});

describe("formatBusinessMinutes", () => {
  it("당일 시각은 HH:MM", () => {
    expect(formatBusinessMinutes(1020)).toBe("17:00");
    expect(formatBusinessMinutes(725)).toBe("12:05");
  });

  it("자정 이후는 `익일`을 붙인다", () => {
    expect(formatBusinessMinutes(1440)).toBe("익일 00:00");
    expect(formatBusinessMinutes(1510)).toBe("익일 01:10");
  });

  it("영업일 0시 이전은 `전일`을 붙인다", () => {
    expect(formatBusinessMinutes(-60)).toBe("전일 23:00");
  });

  it("구간은 `~`로 잇는다", () => {
    expect(formatMinuteRange({ startMin: 1020, endMin: 1500 })).toBe(
      "17:00 ~ 익일 01:00",
    );
  });
});

describe("resolveSliderAxis", () => {
  it("기본 축은 낮 12:00 ~ 익일 06:00", () => {
    expect(resolveSliderAxis({ startMin: 1020, endMin: 1500 })).toEqual({
      minMin: 720,
      maxMin: 1800,
    });
  });

  it("축 밖의 기존 일정은 정시 단위로 축을 넓혀 담는다", () => {
    expect(resolveSliderAxis({ startMin: 630, endMin: 1850 })).toEqual({
      minMin: 600,
      maxMin: 1860,
    });
  });
});

describe("moveRangeThumb", () => {
  const axis = { minMin: 720, maxMin: 1800 };

  it("움직인 손잡이만 30분 단위로 맞춘다", () => {
    expect(
      moveRangeThumb({ startMin: 960, endMin: 1510 }, "start", 1004, axis),
    ).toEqual({ startMin: 990, endMin: 1510 });
    expect(
      moveRangeThumb({ startMin: 960, endMin: 1510 }, "end", 1396, axis),
    ).toEqual({ startMin: 960, endMin: 1410 });
  });

  it("출근 손잡이는 퇴근 30분 전을 넘지 못한다", () => {
    expect(
      moveRangeThumb({ startMin: 1020, endMin: 1380 }, "start", 1500, axis),
    ).toEqual({ startMin: 1350, endMin: 1380 });
  });

  it("퇴근 손잡이는 출근 30분 뒤보다 앞설 수 없다", () => {
    expect(
      moveRangeThumb({ startMin: 1020, endMin: 1380 }, "end", 800, axis),
    ).toEqual({ startMin: 1020, endMin: 1050 });
  });

  it("상대 손잡이가 30분 단위가 아니어도 간격은 30분 이상을 지킨다", () => {
    // 퇴근 23:10(1390) → 출근은 22:30(1350)까지
    expect(
      moveRangeThumb({ startMin: 1020, endMin: 1390 }, "start", 1500, axis),
    ).toEqual({ startMin: 1350, endMin: 1390 });
  });

  it("축을 벗어나지 않는다", () => {
    expect(
      moveRangeThumb({ startMin: 1020, endMin: 1380 }, "start", 100, axis),
    ).toEqual({ startMin: 720, endMin: 1380 });
    expect(
      moveRangeThumb({ startMin: 1020, endMin: 1380 }, "end", 9999, axis),
    ).toEqual({ startMin: 1020, endMin: 1800 });
  });
});

describe("평일·주말 기본값", () => {
  const defaults = {
    weekday: { startMin: 1080, endMin: 1380 },
    weekend: { startMin: 960, endMin: 1560 },
  };

  it("토·일은 주말이다", () => {
    expect(isWeekendBusinessDate("2026-12-12")).toBe(true); // 토
    expect(isWeekendBusinessDate("2026-12-13")).toBe(true); // 일
    expect(isWeekendBusinessDate("2026-12-11")).toBe(false); // 금
    expect(isWeekendBusinessDate("2026-12-14")).toBe(false); // 월
  });

  it("영업일의 요일에 맞는 기본 구간을 준다", () => {
    expect(defaultRangeForDate("2026-12-10", defaults)).toEqual(defaults.weekday);
    expect(defaultRangeForDate("2026-12-12", defaults)).toEqual(defaults.weekend);
  });

  it("날짜가 잘못됐으면 평일 기본값", () => {
    expect(defaultRangeForDate("", defaults)).toEqual(defaults.weekday);
  });
});

describe("isValidDefaultRange", () => {
  it("영업일 창(06:00 ~ 익일 06:00) 안의 30분 단위 구간만 받는다", () => {
    expect(isValidDefaultRange({ startMin: 1020, endMin: 1500 })).toBe(true);
    expect(isValidDefaultRange({ startMin: 360, endMin: 1800 })).toBe(true);
    expect(isValidDefaultRange({ startMin: 1020, endMin: 1020 })).toBe(false);
    expect(isValidDefaultRange({ startMin: 1380, endMin: 1020 })).toBe(false);
    expect(isValidDefaultRange({ startMin: 1010, endMin: 1500 })).toBe(false);
    expect(isValidDefaultRange({ startMin: 330, endMin: 1500 })).toBe(false);
    expect(isValidDefaultRange({ startMin: 1020, endMin: 1830 })).toBe(false);
    expect(isValidDefaultRange({ startMin: 1020.5, endMin: 1500 })).toBe(false);
  });
});

describe("toShiftTimeDefaults", () => {
  it("매장 행의 값 4개를 기본 구간으로 바꾼다", () => {
    expect(
      toShiftTimeDefaults({
        weekday_shift_start_min: 1080,
        weekday_shift_end_min: 1380,
        weekend_shift_start_min: 960,
        weekend_shift_end_min: 1560,
      }),
    ).toEqual({
      weekday: { startMin: 1080, endMin: 1380 },
      weekend: { startMin: 960, endMin: 1560 },
    });
  });

  it("행이 없거나 값이 잘못됐으면 코드 기본값으로 대신한다", () => {
    expect(toShiftTimeDefaults(null)).toEqual(FALLBACK_SHIFT_TIME_DEFAULTS);
    expect(
      toShiftTimeDefaults({
        weekday_shift_start_min: 1380,
        weekday_shift_end_min: 1020,
        weekend_shift_start_min: 960,
        weekend_shift_end_min: 1560,
      }),
    ).toEqual({
      weekday: FALLBACK_SHIFT_TIME_DEFAULTS.weekday,
      weekend: { startMin: 960, endMin: 1560 },
    });
  });
});
