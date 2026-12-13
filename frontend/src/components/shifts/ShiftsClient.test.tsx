// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  DayAttendanceInput,
  DayOperation,
} from "@/lib/shifts/day-records";
import type { ShiftTimeDefaults } from "@/lib/shifts/time-range";
import {
  ShiftsClient,
  type ShiftItemData,
  type ShiftStaffOption,
} from "./ShiftsClient";

const actions = vi.hoisted(() => ({
  createShiftAction: vi.fn(),
  requestShiftChangeAction: vi.fn(),
  updateShiftAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  unstable_rethrow: () => {},
}));

vi.mock("@/app/actions/shifts", () => ({
  createShiftAction: actions.createShiftAction,
  deleteShiftAction: vi.fn(),
  requestShiftChangeAction: actions.requestShiftChangeAction,
  reviewShiftAction: vi.fn(),
  updateShiftAction: actions.updateShiftAction,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const TODAY = "2026-12-14";
const WEEK = [
  "2026-12-14",
  "2026-12-15",
  "2026-12-16",
  "2026-12-17",
  "2026-12-18",
  "2026-12-19",
  "2026-12-20",
];

// page.tsx 는 재직 중인 직원만 선택지로 보낸다. 퇴사자(박퇴사)는 여기에 없다.
const STAFF: ShiftStaffOption[] = [
  { id: "p-owner", name: "사장", role: "OWNER", isActive: true },
  { id: "p-kim", name: "김크루", role: "CREW", isActive: true },
  { id: "p-lee", name: "이매니저", role: "MANAGER", isActive: true },
];

// 평일 18:00~23:00, 주말(토·일) 16:00~익일 02:00
const DEFAULTS: ShiftTimeDefaults = {
  weekday: { startMin: 1080, endMin: 1380 },
  weekend: { startMin: 960, endMin: 1560 },
};

function shiftOf(profileId: string, staffName: string): ShiftItemData {
  return {
    id: `shift-${profileId}`,
    profileId,
    staffName,
    businessDate: TODAY,
    scheduledStartAt: "2026-12-14T08:00:00.000Z", // 17:00 KST
    scheduledEndAt: "2026-12-14T14:00:00.000Z", // 23:00 KST
    isOpenShift: false,
    isAbsent: false,
    absentNote: null,
    requestStatus: "NONE",
    requestedSubstituteId: null,
    requestedSubstituteName: null,
    requestedStartAt: null,
    requestedEndAt: null,
    requestNote: null,
    reviewedByName: null,
    reviewedAt: null,
    hasAttendance: false,
    isDateClosed: false,
    isPayrollLocked: false,
  };
}

function openEditorFor(shift: ShiftItemData) {
  render(
    <ShiftsClient
      storeName="벌컥"
      actorProfileId="p-owner"
      actorRole="OWNER"
      todayBusinessDate={TODAY}
      weekStartDate={WEEK[0]!}
      weekDates={WEEK}
      initialTab="schedule"
      closedDates={[]}
      lockedMonths={[]}
      operations={[]}
      operationsLoaded
      weekAttendances={[]}
      attendancesLoaded
      shiftTimeDefaults={DEFAULTS}
      staffOptions={STAFF}
      weekShifts={[shift]}
      requestShifts={[]}
      myEligibleShifts={[]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "일정 수정" }));
  const dialog = screen.getByRole("dialog");
  const select = within(dialog).getByLabelText(/대상 직원/) as HTMLSelectElement;
  const save = within(dialog).getByRole("button", { name: "근무 일정 저장" });
  return { dialog, select, save: save as HTMLButtonElement };
}

function displayedOption(select: HTMLSelectElement): HTMLOptionElement {
  const option = select.selectedOptions[0];
  if (!option) throw new Error("선택된 항목이 없습니다.");
  return option;
}

describe("ShiftsClient 퇴사자 근무 일정 수정 (M1-B05, Issue #56·#64)", () => {
  it("퇴사자의 일정을 열면 대상 직원 칸에 그 퇴사자를 '(퇴사)'로 표시하고 담당자를 그대로 둘 수 있다고 안내한다", () => {
    const { dialog, select } = openEditorFor(shiftOf("p-retired", "박퇴사"));

    expect(displayedOption(select).textContent).toBe("박퇴사 (퇴사)");
    expect(select.value).toBe("p-retired");
    expect(
      within(dialog).getByText(/담당자를 그대로 두면 시간을 고쳐 저장할 수 있어요/),
    ).toBeTruthy();
  });

  it("담당자를 그대로 두고 퇴근 예정 시각을 고치면 퇴사자 그대로 저장한다", async () => {
    actions.updateShiftAction.mockResolvedValue({ ok: true });
    const { dialog, save } = openEditorFor(shiftOf("p-retired", "박퇴사"));

    expect(save.disabled).toBe(false);
    fireEvent.change(within(dialog).getByLabelText("퇴근 예정 시각"), {
      target: { value: "1410" }, // 23:30
    });
    fireEvent.click(save);

    await waitFor(() =>
      expect(actions.updateShiftAction).toHaveBeenCalledWith(
        expect.objectContaining({
          shiftId: "shift-p-retired",
          profileId: "p-retired",
          scheduledEndAt: "2026-12-14T14:30:00.000Z", // 23:30 KST
        }),
      ),
    );
  });

  it("재직 중인 직원으로 바꾸면 그 직원으로 저장하고, 다시 퇴사자로 되돌릴 수도 있다", async () => {
    actions.updateShiftAction.mockResolvedValue({ ok: true });
    const { dialog, select, save } = openEditorFor(
      shiftOf("p-retired", "박퇴사"),
    );

    // 선택지 맨 앞의 재직 직원도 직접 고를 수 있어야 한다.
    fireEvent.change(select, { target: { value: "p-kim" } });
    expect(displayedOption(select).textContent).toBe("김크루 (크루)");
    expect(within(dialog).queryByText(/담당자를 그대로 두면/)).toBeNull();
    expect(save.disabled).toBe(false);

    fireEvent.change(select, { target: { value: "p-retired" } });
    expect(displayedOption(select).textContent).toBe("박퇴사 (퇴사)");
    expect(save.disabled).toBe(false);

    fireEvent.change(select, { target: { value: "p-kim" } });
    fireEvent.click(save);
    await waitFor(() =>
      expect(actions.updateShiftAction).toHaveBeenCalledWith(
        expect.objectContaining({
          shiftId: "shift-p-retired",
          profileId: "p-kim",
        }),
      ),
    );
  });

  it("재직 중인 직원의 일정은 그 직원이 선택된 채로 열리고 퇴사 표시가 없다", () => {
    const { dialog, select, save } = openEditorFor(shiftOf("p-lee", "이매니저"));

    expect(displayedOption(select).textContent).toBe("이매니저 (매니저)");
    expect(within(select).queryByText(/퇴사/)).toBeNull();
    expect(within(dialog).queryByText(/퇴사한 직원의 일정이에요/)).toBeNull();
    expect(save.disabled).toBe(false);
  });
});

// Issue #74: 지난 영업일은 예정이 아니라 실제 기록으로, 오픈 없이 지난 날은 미마감과 구분해 보여 준다.
describe("ShiftsClient 주간 캘린더 출근 기록 (M1-S06, Issue #74)", () => {
  const RECORD_TODAY = "2026-12-10"; // 목
  const RECORD_WEEK = [
    "2026-12-07",
    "2026-12-08",
    "2026-12-09",
    "2026-12-10",
    "2026-12-11",
    "2026-12-12",
    "2026-12-13",
  ];

  function closedOperation(businessDate: string): DayOperation {
    return {
      businessDate,
      status: "CLOSED",
      openedAt: `${businessDate}T08:30:00.000Z`, // 17:30 KST
      closedAt: `${businessDate}T14:42:00.000Z`, // 23:42 KST
    };
  }

  function shiftOn(
    profileId: string,
    staffName: string,
    businessDate: string,
  ): ShiftItemData {
    return {
      ...shiftOf(profileId, staffName),
      id: `shift-${profileId}-${businessDate}`,
      businessDate,
      scheduledStartAt: `${businessDate}T10:00:00.000Z`, // 19:00 KST
      scheduledEndAt: `${businessDate}T14:00:00.000Z`, // 23:00 KST
    };
  }

  function renderWeek({
    weekShifts,
    weekAttendances = [],
    operations = [
      closedOperation("2026-12-07"),
      closedOperation("2026-12-09"),
    ],
    operationsLoaded = true,
    attendancesLoaded = true,
  }: {
    weekShifts: ShiftItemData[];
    weekAttendances?: DayAttendanceInput[];
    operations?: DayOperation[];
    operationsLoaded?: boolean;
    attendancesLoaded?: boolean;
  }) {
    render(
      <ShiftsClient
        storeName="벌컥"
        actorProfileId="p-owner"
        actorRole="OWNER"
        todayBusinessDate={RECORD_TODAY}
        weekStartDate={RECORD_WEEK[0]!}
        weekDates={RECORD_WEEK}
        initialTab="schedule"
        closedDates={operations
          .filter((op) => op.status === "CLOSED")
          .map((op) => op.businessDate)}
        lockedMonths={[]}
        operations={operations}
        operationsLoaded={operationsLoaded}
        weekAttendances={weekAttendances}
        attendancesLoaded={attendancesLoaded}
        shiftTimeDefaults={DEFAULTS}
        staffOptions={STAFF}
        weekShifts={weekShifts}
        requestShifts={[]}
        myEligibleShifts={[]}
      />,
    );
  }

  function dayButton(weekday: string, day: number): HTMLElement {
    return screen.getByRole("button", {
      name: new RegExp(`^\\s*${weekday}\\s*${day}(?!\\d)`),
    });
  }

  it("오픈 없이 지난 날은 칸에 '오픈 없음'과 '출근 기록 없음'을 적는다", () => {
    renderWeek({ weekShifts: [shiftOn("p-kim", "김크루", "2026-12-08")] });

    const tuesday = dayButton("화", 8);
    expect(within(tuesday).getByText("오픈 없음")).toBeTruthy();
    expect(within(tuesday).getByText("김크루")).toBeTruthy();
    expect(within(tuesday).getByText("출근 기록 없음")).toBeTruthy();
  });

  it("오픈 없이 지난 날을 누르면 제목이 '근무 예정자'가 아니라 '근무 기록'이고 오픈 기록이 없다고 알린다", () => {
    renderWeek({ weekShifts: [shiftOn("p-kim", "김크루", "2026-12-08")] });

    fireEvent.click(dayButton("화", 8));

    expect(
      screen.getByRole("heading", { name: "12월 8일 (화) 근무 기록" }),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { name: /근무 예정자/ })).toBeNull();
    expect(
      screen.getByText("이 영업일은 매장 오픈 기록이 없습니다."),
    ).toBeTruthy();
    expect(
      screen.getByText("출근 기록 없음 · 예정 19:00~23:00"),
    ).toBeTruthy();
  });

  it("마감한 지난 날 칸에는 예정 시각이 아니라 실제 출퇴근 시각이 나온다", () => {
    renderWeek({
      weekShifts: [shiftOn("p-lee", "이매니저", "2026-12-07")],
      weekAttendances: [
        {
          profileId: "p-lee",
          staffName: "이매니저",
          businessDate: "2026-12-07",
          clockInAt: "2026-12-07T07:55:00.000Z", // 16:55 KST
          clockOutAt: "2026-12-07T14:45:00.000Z", // 23:45 KST
          isAdjusted: false,
          breakMinutes: null,
          isVoid: false,
        },
      ],
    });

    const monday = dayButton("월", 7);
    expect(within(monday).getByText("마감")).toBeTruthy();
    expect(within(monday).getByText("16:55~23:45")).toBeTruthy();
    expect(within(monday).queryByText("19:00~23:00")).toBeNull();
  });

  it("마감한 날의 상세보기는 매장 오픈·마감 시각과 사람별 실제·예정 시각을 함께 보여 준다", () => {
    renderWeek({
      weekShifts: [shiftOn("p-lee", "이매니저", "2026-12-07")],
      weekAttendances: [
        {
          profileId: "p-lee",
          staffName: "이매니저",
          businessDate: "2026-12-07",
          clockInAt: "2026-12-07T07:55:00.000Z",
          clockOutAt: "2026-12-07T14:45:00.000Z",
          isAdjusted: true,
          breakMinutes: 30,
          isVoid: false,
        },
      ],
    });

    fireEvent.click(dayButton("월", 7));

    expect(
      screen.getByRole("heading", { name: "12월 7일 (월) 근무 기록" }),
    ).toBeTruthy();
    expect(screen.getByText("오픈 17:30 · 마감 23:42")).toBeTruthy();
    expect(
      screen.getByText("16:55~23:45 · 예정 19:00~23:00 · 휴게 30분"),
    ).toBeTruthy();
    expect(screen.getByText("보정")).toBeTruthy();
    expect(screen.getByText("마감 완료 · 일정 수정 불가")).toBeTruthy();
  });

  it("앞날은 제목이 '근무 예정자'이고 칸에 예정 시각이 나온다", () => {
    renderWeek({ weekShifts: [shiftOn("p-kim", "김크루", "2026-12-11")] });

    const friday = dayButton("금", 11);
    expect(within(friday).getByText("예정")).toBeTruthy();
    expect(within(friday).getByText("19:00~23:00")).toBeTruthy();

    fireEvent.click(friday);
    expect(
      screen.getByRole("heading", { name: "12월 11일 (금) 근무 예정자" }),
    ).toBeTruthy();
  });

  it("근무 일정 없이 출근한 사람도 그날 칸에 나온다", () => {
    renderWeek({
      weekShifts: [],
      weekAttendances: [
        {
          profileId: "p-owner",
          staffName: "김사장",
          businessDate: "2026-12-09",
          clockInAt: "2026-12-09T08:01:00.000Z", // 17:01 KST
          clockOutAt: "2026-12-09T14:30:00.000Z", // 23:30 KST
          isAdjusted: false,
          breakMinutes: null,
          isVoid: false,
        },
      ],
    });

    const wednesday = dayButton("수", 9);
    expect(within(wednesday).getByText("김사장")).toBeTruthy();
    expect(within(wednesday).getByText("17:01~23:30")).toBeTruthy();
  });

  it("영업일 상태를 읽지 못했으면 지난 날을 '오픈 없음'이라고 단정하지 않는다", () => {
    renderWeek({
      weekShifts: [shiftOn("p-kim", "김크루", "2026-12-08")],
      operations: [],
      operationsLoaded: false,
    });

    expect(within(dayButton("화", 8)).queryByText("오픈 없음")).toBeNull();
    fireEvent.click(dayButton("화", 8));
    expect(
      screen.queryByText("이 영업일은 매장 오픈 기록이 없습니다."),
    ).toBeNull();
    expect(
      screen.getByText("영업일 상태를 불러오지 못했습니다."),
    ).toBeTruthy();
  });

  it("출퇴근 기록을 읽지 못했으면 지난 날을 '출근 기록 없음'·'근무 기록 없음'이라고 단정하지 않는다", () => {
    renderWeek({
      weekShifts: [shiftOn("p-kim", "김크루", "2026-12-08")],
      attendancesLoaded: false,
    });

    const tuesday = dayButton("화", 8);
    expect(within(tuesday).queryByText("출근 기록 없음")).toBeNull();
    expect(within(tuesday).getByText("예정 19:00~23:00")).toBeTruthy();
    expect(within(dayButton("수", 9)).queryByText("근무 기록 없음")).toBeNull();

    fireEvent.click(tuesday);
    expect(
      screen.getByText("출퇴근 기록을 불러오지 못했습니다."),
    ).toBeTruthy();
    expect(screen.queryByText(/출근 기록 없음/)).toBeNull();
  });
});

describe("ShiftsClient 근무 시간 슬라이더와 오픈 권한 (M1-B05·B06, Issue #80)", () => {
  function renderShifts({
    actorProfileId = "p-owner",
    actorRole = "OWNER" as "OWNER" | "MANAGER" | "CREW",
    weekShifts = [] as ShiftItemData[],
    myEligibleShifts = [] as ShiftItemData[],
  } = {}) {
    render(
      <ShiftsClient
        storeName="벌컥"
        actorProfileId={actorProfileId}
        actorRole={actorRole}
        todayBusinessDate={TODAY}
        weekStartDate={WEEK[0]!}
        weekDates={WEEK}
        initialTab="schedule"
        closedDates={[]}
        lockedMonths={[]}
        operations={[]}
        operationsLoaded
        weekAttendances={[]}
        attendancesLoaded
        shiftTimeDefaults={DEFAULTS}
        staffOptions={STAFF}
        weekShifts={weekShifts}
        requestShifts={[]}
        myEligibleShifts={myEligibleShifts}
      />,
    );
  }

  function openCreate() {
    renderShifts();
    fireEvent.click(screen.getByRole("button", { name: "일정 등록" }));
    return screen.getByRole("dialog");
  }

  it("등록 시트에 시각 입력칸과 '자정 경과' 체크가 없고 슬라이더 손잡이 2개가 있다", () => {
    const dialog = openCreate();

    expect(within(dialog).queryByText(/자정 경과/)).toBeNull();
    const start = within(dialog).getByLabelText("출근 예정 시각") as HTMLInputElement;
    const end = within(dialog).getByLabelText("퇴근 예정 시각") as HTMLInputElement;
    expect(start.type).toBe("range");
    expect(end.type).toBe("range");
  });

  it("평일 영업일은 평일 기본 시간으로 열리고, 주말로 바꾸면 주말 기본 시간으로 바뀐다", () => {
    const dialog = openCreate(); // 2026-12-14 (월)

    expect(within(dialog).getByText("18:00 ~ 23:00")).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText(/영업일/), {
      target: { value: "2026-12-19" }, // 토
    });
    expect(within(dialog).getByText("16:00 ~ 익일 02:00")).toBeTruthy();
  });

  it("손잡이를 한 번 움직인 뒤에는 영업일을 바꿔도 고른 시간을 덮어쓰지 않는다", () => {
    const dialog = openCreate();

    fireEvent.change(within(dialog).getByLabelText("퇴근 예정 시각"), {
      target: { value: "1500" }, // 익일 01:00
    });
    fireEvent.change(within(dialog).getByLabelText(/영업일/), {
      target: { value: "2026-12-19" },
    });

    expect(within(dialog).getByText("18:00 ~ 익일 01:00")).toBeTruthy();
  });

  it("출근이 자정 뒤인 근무도 고른 영업일 그대로 등록한다", async () => {
    actions.createShiftAction.mockResolvedValue({ ok: true, shiftId: "new" });
    const dialog = openCreate(); // 2026-12-14 (월), 18:00 ~ 23:00

    fireEvent.change(within(dialog).getByLabelText("퇴근 예정 시각"), {
      target: { value: "1560" }, // 익일 02:00
    });
    fireEvent.change(within(dialog).getByLabelText("출근 예정 시각"), {
      target: { value: "1500" }, // 익일 01:00
    });
    expect(within(dialog).getByText("익일 01:00 ~ 익일 02:00")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "근무 일정 등록" }));

    // 익일 01:00 KST 는 06:00 경계 전이라 같은 영업일(12-14)에 속한다.
    await waitFor(() =>
      expect(actions.createShiftAction).toHaveBeenCalledWith(
        expect.objectContaining({
          businessDate: TODAY,
          scheduledStartAt: "2026-12-14T16:00:00.000Z", // 12-15 01:00 KST
          scheduledEndAt: "2026-12-14T17:00:00.000Z", // 12-15 02:00 KST
        }),
      ),
    );
  });

  it("자정을 넘기는 근무를 체크 없이 등록한다", async () => {
    actions.createShiftAction.mockResolvedValue({ ok: true, shiftId: "new" });
    const dialog = openCreate();

    fireEvent.change(within(dialog).getByLabelText("퇴근 예정 시각"), {
      target: { value: "1500" }, // 익일 01:00
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "근무 일정 등록" }));

    await waitFor(() =>
      expect(actions.createShiftAction).toHaveBeenCalledWith(
        expect.objectContaining({
          businessDate: TODAY,
          scheduledStartAt: "2026-12-14T09:00:00.000Z", // 18:00 KST
          scheduledEndAt: "2026-12-14T16:00:00.000Z", // 익일 01:00 KST
        }),
      ),
    );
  });

  it("30분 단위가 아닌 기존 일정은 손대지 않고 저장하면 시각이 그대로다", async () => {
    actions.updateShiftAction.mockResolvedValue({ ok: true });
    const { dialog, save } = openEditorFor({
      ...shiftOf("p-kim", "김크루"),
      scheduledStartAt: "2026-12-14T07:00:00.000Z", // 16:00 KST
      scheduledEndAt: "2026-12-14T16:10:00.000Z", // 익일 01:10 KST
    });

    expect(within(dialog).getByText("16:00 ~ 익일 01:10")).toBeTruthy();
    fireEvent.click(save);

    await waitFor(() =>
      expect(actions.updateShiftAction).toHaveBeenCalledWith(
        expect.objectContaining({
          scheduledStartAt: "2026-12-14T07:00:00.000Z",
          scheduledEndAt: "2026-12-14T16:10:00.000Z",
        }),
      ),
    );
  });

  it("크루를 고르면 '오픈 권한 지정' 체크가 보이고 매니저를 고르면 사라진다", () => {
    const dialog = openCreate();
    const select = within(dialog).getByLabelText(/대상 직원/);

    fireEvent.change(select, { target: { value: "p-kim" } });
    expect(within(dialog).getByLabelText(/오픈 권한 지정/)).toBeTruthy();
    expect(within(dialog).queryByText(/오픈 담당/)).toBeNull();

    fireEvent.change(select, { target: { value: "p-lee" } });
    expect(within(dialog).queryByLabelText(/오픈 권한 지정/)).toBeNull();
  });

  it("크루에게 오픈 권한을 주면 그 값으로 저장한다", async () => {
    actions.createShiftAction.mockResolvedValue({ ok: true, shiftId: "new" });
    const dialog = openCreate();

    fireEvent.change(within(dialog).getByLabelText(/대상 직원/), {
      target: { value: "p-kim" },
    });
    fireEvent.click(within(dialog).getByLabelText(/오픈 권한 지정/));
    fireEvent.click(within(dialog).getByRole("button", { name: "근무 일정 등록" }));

    await waitFor(() =>
      expect(actions.createShiftAction).toHaveBeenCalledWith(
        expect.objectContaining({ profileId: "p-kim", isOpenShift: true }),
      ),
    );
  });

  it("매니저 일정은 예전에 오픈 권한이 켜져 있었어도 끈 채로 저장한다", async () => {
    actions.updateShiftAction.mockResolvedValue({ ok: true });
    const { save } = openEditorFor({
      ...shiftOf("p-lee", "이매니저"),
      isOpenShift: true,
    });

    fireEvent.click(save);

    await waitFor(() =>
      expect(actions.updateShiftAction).toHaveBeenCalledWith(
        expect.objectContaining({ profileId: "p-lee", isOpenShift: false }),
      ),
    );
  });

  it("일정 배지는 '오픈 담당'이 아니라 '오픈 권한'이라고 적는다", () => {
    renderShifts({
      weekShifts: [{ ...shiftOf("p-kim", "김크루"), isOpenShift: true }],
    });

    expect(screen.getByText("오픈 권한")).toBeTruthy();
    expect(screen.queryByText("오픈 담당")).toBeNull();
  });

  it("대타·근무 변경 요청의 희망 시각도 슬라이더로 고르고 '자정 경과' 체크가 없다", async () => {
    actions.requestShiftChangeAction.mockResolvedValue({ ok: true });
    const mine = shiftOf("p-kim", "김크루");
    renderShifts({
      actorProfileId: "p-kim",
      actorRole: "CREW",
      weekShifts: [mine],
      myEligibleShifts: [mine],
    });

    fireEvent.click(screen.getByRole("button", { name: "대타·변경 요청" }));
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByLabelText(/근무 시간 변경 함께 요청/));

    expect(within(dialog).queryByText(/자정 경과/)).toBeNull();
    // 고른 일정의 시각(17:00~23:00)에서 시작한다.
    expect(within(dialog).getByText("17:00 ~ 23:00")).toBeTruthy();

    fireEvent.change(within(dialog).getByLabelText("희망 퇴근 시각"), {
      target: { value: "1470" }, // 익일 00:30
    });
    fireEvent.click(within(dialog).getByRole("button", { name: /요청/ }));

    await waitFor(() =>
      expect(actions.requestShiftChangeAction).toHaveBeenCalledWith(
        expect.objectContaining({
          shiftId: mine.id,
          requestedStartAt: "2026-12-14T08:00:00.000Z", // 17:00 KST
          requestedEndAt: "2026-12-14T15:30:00.000Z", // 익일 00:30 KST
        }),
      ),
    );
  });
});
