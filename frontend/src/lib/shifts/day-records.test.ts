import { describe, expect, it } from "vitest";
import {
  buildDayEntries,
  computeTimelineRange,
  DAY_STATUS_LABEL,
  isDayOver,
  isOperationHistoryComplete,
  resolveDayStatus,
  timelineBar,
  timelineHourTicks,
  toWeekAttendances,
  type DayAttendanceInput,
  type DayOperation,
  type DayShiftInput,
} from "./day-records";

const TODAY = "2026-12-10";

function operation(
  businessDate: string,
  status: "OPENED" | "CLOSED",
): DayOperation {
  return {
    businessDate,
    status,
    openedAt: `${businessDate}T08:30:00.000Z`, // 17:30 KST
    closedAt: status === "CLOSED" ? `${businessDate}T14:42:00.000Z` : null,
  };
}

function shift(
  profileId: string,
  businessDate: string,
  overrides: Partial<DayShiftInput> = {},
): DayShiftInput {
  return {
    id: `shift-${profileId}-${businessDate}`,
    profileId,
    staffName: profileId,
    scheduledStartAt: `${businessDate}T10:00:00.000Z`, // 19:00 KST
    scheduledEndAt: `${businessDate}T14:00:00.000Z`, // 23:00 KST
    isAbsent: false,
    ...overrides,
  };
}

function attendance(
  profileId: string,
  businessDate: string,
  overrides: Partial<DayAttendanceInput> = {},
): DayAttendanceInput {
  return {
    profileId,
    staffName: profileId,
    businessDate,
    clockInAt: `${businessDate}T07:55:00.000Z`, // 16:55 KST
    clockOutAt: `${businessDate}T14:45:00.000Z`, // 23:45 KST
    isAdjusted: false,
    breakMinutes: null,
    isVoid: false,
    ...overrides,
  };
}

describe("resolveDayStatus (근무표 영업일 상태)", () => {
  it("마감한 영업일은 CLOSED다", () => {
    expect(
      resolveDayStatus({
        businessDate: "2026-12-07",
        todayBusinessDate: TODAY,
        operation: operation("2026-12-07", "CLOSED"),
        operationsLoaded: true,
      }),
    ).toBe("CLOSED");
  });

  it("오픈 기록이 없는 지난 영업일은 미마감이 아니라 NO_OPEN이다 (Issue #74 화요일)", () => {
    expect(
      resolveDayStatus({
        businessDate: "2026-12-08",
        todayBusinessDate: TODAY,
        operation: null,
        operationsLoaded: true,
      }),
    ).toBe("NO_OPEN");
  });

  it("열어 두고 닫지 않은 지난 영업일은 UNCLOSED다", () => {
    expect(
      resolveDayStatus({
        businessDate: "2026-12-09",
        todayBusinessDate: TODAY,
        operation: operation("2026-12-09", "OPENED"),
        operationsLoaded: true,
      }),
    ).toBe("UNCLOSED");
  });

  it("오늘은 오픈 전이면 TODAY, 오픈했으면 OPEN이다", () => {
    expect(
      resolveDayStatus({
        businessDate: TODAY,
        todayBusinessDate: TODAY,
        operation: null,
        operationsLoaded: true,
      }),
    ).toBe("TODAY");
    expect(
      resolveDayStatus({
        businessDate: TODAY,
        todayBusinessDate: TODAY,
        operation: operation(TODAY, "OPENED"),
        operationsLoaded: true,
      }),
    ).toBe("OPEN");
  });

  it("아직 오지 않은 영업일은 UPCOMING이다", () => {
    expect(
      resolveDayStatus({
        businessDate: "2026-12-11",
        todayBusinessDate: TODAY,
        operation: null,
        operationsLoaded: true,
      }),
    ).toBe("UPCOMING");
  });

  it("영업일 상태를 읽지 못했으면 지난 날을 오픈 없음으로 단정하지 않는다", () => {
    expect(
      resolveDayStatus({
        businessDate: "2026-12-08",
        todayBusinessDate: TODAY,
        operation: null,
        operationsLoaded: false,
      }),
    ).toBe("UNKNOWN");
    expect(DAY_STATUS_LABEL.UNKNOWN).toBe("");
  });

  it("상태별 표시 문구", () => {
    expect(DAY_STATUS_LABEL.CLOSED).toBe("마감");
    expect(DAY_STATUS_LABEL.UNCLOSED).toBe("미마감");
    expect(DAY_STATUS_LABEL.NO_OPEN).toBe("오픈 없음");
    expect(DAY_STATUS_LABEL.OPEN).toBe("영업 중");
    expect(DAY_STATUS_LABEL.TODAY).toBe("오늘");
    expect(DAY_STATUS_LABEL.UPCOMING).toBe("예정");
  });
});

describe("isOperationHistoryComplete (영업일 행이 없을 때 '오픈 없음'으로 봐도 되는가)", () => {
  it("서버 전용 조회 결과는 역할과 관계없이 전부로 본다", () => {
    expect(
      isOperationHistoryComplete({ ok: true, source: "lookup" }, false),
    ).toBe(true);
    expect(
      isOperationHistoryComplete({ ok: true, source: "lookup" }, true),
    ).toBe(true);
  });

  it("세션 조회로 대체됐을 때 관리자는 전부 읽으므로 그대로 본다", () => {
    expect(
      isOperationHistoryComplete({ ok: true, source: "session" }, true),
    ).toBe(true);
  });

  it("세션 조회로 대체됐을 때 크루는 마감한 영업일을 못 읽으므로 전부로 보지 않는다", () => {
    expect(
      isOperationHistoryComplete({ ok: true, source: "session" }, false),
    ).toBe(false);
  });

  it("조회에 실패하면 전부로 보지 않는다", () => {
    expect(isOperationHistoryComplete({ ok: false }, true)).toBe(false);
  });
});

describe("isDayOver (지난 영업일 판정)", () => {
  it("지난 날짜와 마감한 오늘은 끝난 영업일이다", () => {
    expect(isDayOver("2026-12-08", TODAY, "NO_OPEN")).toBe(true);
    expect(isDayOver(TODAY, TODAY, "CLOSED")).toBe(true);
  });

  it("오픈 전·영업 중인 오늘과 앞날은 끝나지 않았다", () => {
    expect(isDayOver(TODAY, TODAY, "TODAY")).toBe(false);
    expect(isDayOver(TODAY, TODAY, "OPEN")).toBe(false);
    expect(isDayOver("2026-12-11", TODAY, "UPCOMING")).toBe(false);
  });
});

describe("buildDayEntries (날짜 칸에 보여 줄 사람별 기록)", () => {
  it("마감한 오늘에 퇴근 체크가 없는 출근 기록은 '근무 중'이 아니라 '퇴근 미체크'다", () => {
    // 마감은 사장의 미퇴근을 막지 않으므로, 마감한 날에도 퇴근 체크 없는 기록이 남을 수 있다.
    const entries = buildDayEntries({
      businessDate: TODAY,
      todayBusinessDate: TODAY,
      dayStatus: "CLOSED",
      shifts: [],
      attendances: [attendance("사장", TODAY, { clockOutAt: null })],
    });

    expect(entries[0]?.kind).toBe("MISSING_CLOCK_OUT");
    expect(entries[0]?.label).toBe("16:55~퇴근 미체크");
  });

  it("출퇴근 기록을 불러오지 못했으면 지난 날 일정에 '출근 기록 없음'이라고 단정하지 않는다", () => {
    const entries = buildDayEntries({
      businessDate: "2026-12-08",
      todayBusinessDate: TODAY,
      dayStatus: "NO_OPEN",
      shifts: [shift("크루", "2026-12-08")],
      attendances: [],
      attendancesLoaded: false,
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]?.kind).toBe("SCHEDULED");
    expect(entries[0]?.label).toBe("예정 19:00~23:00");
  });

  it("지난 날은 예정 시각이 아니라 실제 출퇴근 시각을 보여 준다", () => {
    const entries = buildDayEntries({
      businessDate: "2026-12-07",
      todayBusinessDate: TODAY,
      dayStatus: "CLOSED",
      shifts: [shift("매니저", "2026-12-07")],
      attendances: [attendance("매니저", "2026-12-07")],
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: "WORKED",
      label: "16:55~23:45",
      shiftId: "shift-매니저-2026-12-07",
      clockInAt: "2026-12-07T07:55:00.000Z",
      clockOutAt: "2026-12-07T14:45:00.000Z",
    });
  });

  it("오픈 없이 지난 날의 근무 일정은 '출근 기록 없음'이다 (Issue #74 화요일)", () => {
    const entries = buildDayEntries({
      businessDate: "2026-12-08",
      todayBusinessDate: TODAY,
      dayStatus: "NO_OPEN",
      shifts: [shift("크루", "2026-12-08")],
      attendances: [],
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: "NO_RECORD",
      label: "출근 기록 없음",
      scheduledStartAt: "2026-12-08T10:00:00.000Z",
    });
  });

  it("미근무 처리한 일정은 '미근무'다", () => {
    const entries = buildDayEntries({
      businessDate: "2026-12-07",
      todayBusinessDate: TODAY,
      dayStatus: "CLOSED",
      shifts: [shift("크루", "2026-12-07", { isAbsent: true })],
      attendances: [],
    });

    expect(entries[0]).toMatchObject({ kind: "ABSENT", label: "미근무" });
  });

  it("관리자가 미근무로 확인한(VOID) 출근 기록은 근무 시각 대신 '미근무'다", () => {
    const entries = buildDayEntries({
      businessDate: "2026-12-08",
      todayBusinessDate: TODAY,
      dayStatus: "NO_OPEN",
      shifts: [shift("크루", "2026-12-08")],
      attendances: [attendance("크루", "2026-12-08", { isVoid: true })],
    });

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "ABSENT", label: "미근무" });
  });

  it("앞날의 일정은 예정 시각이다", () => {
    const entries = buildDayEntries({
      businessDate: "2026-12-11",
      todayBusinessDate: TODAY,
      dayStatus: "UPCOMING",
      shifts: [shift("크루", "2026-12-11")],
      attendances: [],
    });

    expect(entries[0]).toMatchObject({
      kind: "SCHEDULED",
      label: "19:00~23:00",
    });
  });

  it("오늘 아직 출근하지 않은 일정은 '예정'을 붙여 실제 기록과 구분한다", () => {
    const entries = buildDayEntries({
      businessDate: TODAY,
      todayBusinessDate: TODAY,
      dayStatus: "OPEN",
      shifts: [shift("크루", TODAY)],
      attendances: [],
    });

    expect(entries[0]).toMatchObject({
      kind: "SCHEDULED",
      label: "예정 19:00~23:00",
    });
  });

  it("오늘 출근하고 아직 퇴근하지 않았으면 '근무 중'이다", () => {
    const entries = buildDayEntries({
      businessDate: TODAY,
      todayBusinessDate: TODAY,
      dayStatus: "OPEN",
      shifts: [shift("크루", TODAY)],
      attendances: [attendance("크루", TODAY, { clockOutAt: null })],
    });

    expect(entries[0]).toMatchObject({
      kind: "WORKING",
      label: "16:55~근무 중",
    });
  });

  it("지난 날에 퇴근 체크가 없으면 '퇴근 미체크'다", () => {
    const entries = buildDayEntries({
      businessDate: "2026-12-09",
      todayBusinessDate: TODAY,
      dayStatus: "UNCLOSED",
      shifts: [shift("크루", "2026-12-09")],
      attendances: [attendance("크루", "2026-12-09", { clockOutAt: null })],
    });

    expect(entries[0]).toMatchObject({
      kind: "MISSING_CLOCK_OUT",
      label: "16:55~퇴근 미체크",
    });
  });

  it("마감한 오늘에 기록이 없는 일정은 예정이 아니라 '출근 기록 없음'이다", () => {
    const entries = buildDayEntries({
      businessDate: TODAY,
      todayBusinessDate: TODAY,
      dayStatus: "CLOSED",
      shifts: [shift("크루", TODAY)],
      attendances: [],
    });

    expect(entries[0]).toMatchObject({ kind: "NO_RECORD" });
  });

  it("근무 일정 없이 출근한 사람도 일정이 있는 사람 뒤에 나온다", () => {
    const entries = buildDayEntries({
      businessDate: "2026-12-07",
      todayBusinessDate: TODAY,
      dayStatus: "CLOSED",
      shifts: [shift("크루", "2026-12-07")],
      attendances: [
        attendance("사장", "2026-12-07", { isAdjusted: true, breakMinutes: 30 }),
        attendance("크루", "2026-12-07"),
      ],
    });

    expect(entries.map((e) => e.profileId)).toEqual(["크루", "사장"]);
    expect(entries[1]).toMatchObject({
      kind: "WORKED",
      shiftId: null,
      scheduledStartAt: null,
      isAdjusted: true,
      breakMinutes: 30,
    });
  });

  it("다른 영업일의 출근 기록은 섞이지 않는다", () => {
    const entries = buildDayEntries({
      businessDate: "2026-12-08",
      todayBusinessDate: TODAY,
      dayStatus: "NO_OPEN",
      shifts: [],
      attendances: [attendance("크루", "2026-12-07")],
    });

    expect(entries).toEqual([]);
  });
});

describe("타임라인 좌표", () => {
  it("범위는 가장 이른 시각과 가장 늦은 시각을 정시 단위로 감싼다", () => {
    const range = computeTimelineRange([
      "2026-12-07T07:55:00.000Z", // 16:55 KST
      null,
      "2026-12-07T14:45:00.000Z", // 23:45 KST
    ]);

    expect(range).toEqual({
      startMs: Date.parse("2026-12-07T07:00:00.000Z"), // 16:00 KST
      endMs: Date.parse("2026-12-07T15:00:00.000Z"), // 24:00 KST
    });
  });

  it("시각이 하나도 없으면 범위가 없다", () => {
    expect(computeTimelineRange([null, undefined])).toBeNull();
  });

  it("막대는 범위 안의 시작 위치와 폭을 백분율로 돌려준다", () => {
    const range = {
      startMs: Date.parse("2026-12-07T07:00:00.000Z"),
      endMs: Date.parse("2026-12-07T15:00:00.000Z"),
    };

    expect(
      timelineBar(range, "2026-12-07T09:00:00.000Z", "2026-12-07T13:00:00.000Z"),
    ).toEqual({ leftPct: 25, widthPct: 50 });
  });

  it("끝 시각이 없는 막대(근무 중·영업 중)는 범위 끝까지 이어진다", () => {
    const range = {
      startMs: Date.parse("2026-12-07T07:00:00.000Z"),
      endMs: Date.parse("2026-12-07T15:00:00.000Z"),
    };

    expect(timelineBar(range, "2026-12-07T11:00:00.000Z", null)).toEqual({
      leftPct: 50,
      widthPct: 50,
    });
  });

  it("눈금은 KST 정시이고 자정을 넘기면 00부터 다시 센다", () => {
    const ticks = timelineHourTicks({
      startMs: Date.parse("2026-12-07T13:00:00.000Z"), // 22:00 KST
      endMs: Date.parse("2026-12-07T17:00:00.000Z"), // 02:00 KST
    });

    expect(ticks.map((t) => t.label)).toEqual(["22", "23", "00", "01"]);
    expect(ticks.map((t) => t.leftPct)).toEqual([0, 25, 50, 75]);
  });

  it("퇴근 체크가 며칠 뒤에 찍혀 범위가 길어져도 눈금이 겹칠 만큼 늘지 않는다", () => {
    const ticks = timelineHourTicks({
      startMs: Date.parse("2026-12-07T07:00:00.000Z"), // 12/7 16:00 KST
      endMs: Date.parse("2026-12-09T09:00:00.000Z"), // 12/9 18:00 KST, 50시간
    });

    expect(ticks.length).toBeLessThanOrEqual(12);
    expect(ticks[0]).toEqual({ label: "16", leftPct: 0 });
    expect(ticks[1]?.label).toBe("21"); // 5시간 간격
  });
});

describe("toWeekAttendances (출퇴근 기록 행 → 주간 캘린더 입력)", () => {
  const WEEK = ["2026-12-07", "2026-12-08", "2026-12-09"];
  const row = {
    profile_id: "p-kim",
    business_date: "2026-12-07",
    clock_in_at: "2026-12-07T07:55:00.000Z",
    clock_out_at: "2026-12-07T14:45:00.000Z",
    break_minutes: 30,
    status: "ADJUSTED" as const,
    no_open_resolution: null,
  };
  const nameOf = (profileId: string) =>
    profileId === "p-kim" ? "김크루" : undefined;

  it("이번 주 영업일의 기록만 이름을 붙여 돌려준다", () => {
    expect(
      toWeekAttendances(
        [row, { ...row, business_date: "2026-12-01" }],
        WEEK,
        nameOf,
      ),
    ).toEqual([
      {
        profileId: "p-kim",
        staffName: "김크루",
        businessDate: "2026-12-07",
        clockInAt: "2026-12-07T07:55:00.000Z",
        clockOutAt: "2026-12-07T14:45:00.000Z",
        isAdjusted: true,
        breakMinutes: 30,
        isVoid: false,
      },
    ]);
  });

  it("관리자가 미근무로 확인한 기록은 isVoid로 표시한다", () => {
    const [voided] = toWeekAttendances(
      [{ ...row, status: "NORMAL", no_open_resolution: "VOID" }],
      WEEK,
      nameOf,
    );

    expect(voided).toMatchObject({ isVoid: true, isAdjusted: false });
  });

  it("이름을 찾지 못한 프로필은 '직원'으로 적는다", () => {
    const [unknown] = toWeekAttendances(
      [{ ...row, profile_id: "p-gone" }],
      WEEK,
      nameOf,
    );

    expect(unknown?.staffName).toBe("직원");
  });
});
