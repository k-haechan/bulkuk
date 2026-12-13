// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShiftTimeDefaults } from "@/lib/shifts/time-range";
import { CloseWizardClient, type CloseWorkerRow } from "./CloseWizardClient";

const actions = vi.hoisted(() => ({
  adjustAttendanceAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/operations/close",
  unstable_rethrow: () => {},
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("@/app/actions/operations", () => ({
  adjustAttendanceAction: actions.adjustAttendanceAction,
  closeStoreAction: vi.fn(),
  markShiftAbsentAction: vi.fn(),
}));

vi.mock("@/app/actions/supplies", () => ({
  createSupplyRequestAction: vi.fn(),
}));

const BUSINESS_DATE = "2026-12-01";

// GPS로 출퇴근 체크한 완료 근태: 17:00:42 ~ 23:05:17 (KST), 휴게 0분.
const GPS_COMPLETED_ROW: CloseWorkerRow = {
  key: "att-kim",
  profileId: "p-kim",
  staffName: "김크루",
  role: "CREW",
  payType: "HOURLY",
  defaultBreakMinutes: 0,
  attendanceId: "att-kim",
  clockInAt: "2026-12-01T08:00:42.000Z",
  clockOutAt: "2026-12-01T14:05:17.000Z",
  attendanceStatus: "NORMAL",
  breakMinutes: 0,
  shiftId: "shift-kim",
  scheduledStartAt: "2026-12-01T08:00:00.000Z",
  scheduledEndAt: "2026-12-01T14:00:00.000Z",
  isAbsent: false,
  absentNote: null,
};

// 근무 예정 17:00 ~ 23:00 (KST)이지만 출근 체크가 없는 직원.
const NO_ATTENDANCE_ROW: CloseWorkerRow = {
  key: "shift-lee",
  profileId: "p-lee",
  staffName: "이크루",
  role: "CREW",
  payType: "HOURLY",
  defaultBreakMinutes: 0,
  attendanceId: null,
  clockInAt: null,
  clockOutAt: null,
  attendanceStatus: null,
  breakMinutes: null,
  shiftId: "shift-lee",
  scheduledStartAt: "2026-12-01T08:00:00.000Z",
  scheduledEndAt: "2026-12-01T14:00:00.000Z",
  isAbsent: false,
  absentNote: null,
};

beforeEach(() => {
  // 영업일 12월 1일의 마감 진행 중(12월 2일 03:00 KST).
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-01T18:00:00.000Z"));
  actions.adjustAttendanceAction.mockResolvedValue({ ok: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  window.sessionStorage.clear();
});

/** 사장이 고친 매장 설정: 평일 16:30~22:30. 영업일 12월 1일은 화요일이다. */
const STORE_DEFAULTS: ShiftTimeDefaults = {
  weekday: { startMin: 16 * 60 + 30, endMin: 22 * 60 + 30 },
  weekend: { startMin: 15 * 60, endMin: 26 * 60 },
};

function renderCloseWizard(
  workerRows: CloseWorkerRow[] = [GPS_COMPLETED_ROW, NO_ATTENDANCE_ROW],
) {
  render(
    <CloseWizardClient
      actorProfileId="p-owner"
      actorRole="OWNER"
      storeName="벌컥"
      allowedRadiusM={40}
      operationId="op-1"
      businessDate={BUSINESS_DATE}
      openedAt="2026-12-01T07:30:00.000Z"
      openedByName="사장"
      isPayrollLocked={false}
      shiftTimeDefaults={STORE_DEFAULTS}
      workerRows={workerRows}
      closeManuals={[]}
      pendingSuppliesCount={0}
      urgentSuppliesCount={0}
    />,
  );
}

/** 행의 보정 버튼으로 시트를 열고, 입력을 고친 뒤 사유 칩을 골라 저장한다. 액션이 받은 값을 돌려준다. */
async function saveCorrection(
  openButtonName: string,
  edit: (sheet: HTMLElement) => void,
) {
  fireEvent.click(screen.getByText(openButtonName));
  const sheet = screen.getByRole("dialog");
  edit(sheet);
  fireEvent.click(within(sheet).getByRole("button", { name: "현장 확인 후 보정" }));
  fireEvent.click(within(sheet).getByRole("button", { name: "보정 기록 저장하기" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  return actions.adjustAttendanceAction.mock.calls.at(-1)?.[0];
}

function chooseBreak(sheet: HTMLElement, minutes: 0 | 30 | 60) {
  fireEvent.click(within(sheet).getByRole("button", { name: `${minutes}분` }));
}

describe("마감 STEP 1 근태 보정 시트: 휴게만 고친 보정 (Issue #64)", () => {
  it("완료 근태에서 출퇴근 시각을 그대로 두고 휴게만 바꿀 때만 휴게 단독 보정으로 보낸다", async () => {
    renderCloseWizard();

    // 휴게만 바꿈: 출퇴근 시각을 보내지 않고 휴게만 고친다(상태 유지 · ADR-0012 결정 6).
    const breakOnly = await saveCorrection("시각 보정", (sheet) =>
      chooseBreak(sheet, 30),
    );
    expect(breakOnly).toEqual({
      targetProfileId: "p-kim",
      businessDate: BUSINESS_DATE,
      breakMinutes: 30,
      reason: "현장 확인 후 보정",
      breakOnly: true,
    });

    // 퇴근 시각도 바꿈: 지금처럼 출퇴근 시각 전체를 보정한다.
    const timeChanged = await saveCorrection("시각 보정", (sheet) => {
      chooseBreak(sheet, 30);
      fireEvent.change(within(sheet).getByDisplayValue("23:05"), {
        target: { value: "23:30" },
      });
    });
    expect(timeChanged).toEqual({
      targetProfileId: "p-kim",
      businessDate: BUSINESS_DATE,
      clockInAt: "2026-12-01T08:00:00.000Z",
      clockOutAt: "2026-12-01T14:30:00.000Z",
      breakMinutes: 30,
      reason: "현장 확인 후 보정",
      noOpenResolution: null,
    });

    // 근태 기록이 없는 근무 예정자: 채워 둔 예정 시각을 그대로 두고 휴게만 바꿔도 새 기록을 만든다.
    const noAttendance = await saveCorrection("출·퇴근 직접 기입", (sheet) =>
      chooseBreak(sheet, 30),
    );
    expect(noAttendance).toEqual({
      targetProfileId: "p-lee",
      businessDate: BUSINESS_DATE,
      clockInAt: "2026-12-01T08:00:00.000Z",
      clockOutAt: "2026-12-01T14:00:00.000Z",
      breakMinutes: 30,
      reason: "현장 확인 후 보정",
      noOpenResolution: null,
    });
  });
});

describe("마감 STEP 1 근태 보정 시트: 채워 두는 기본 시각 (Issue #47)", () => {
  it("퇴근 미체크 근무자는 출근 기록을 그대로 두고 퇴근 칸에 매장 기본 퇴근 시각을 채운다", async () => {
    // 17:02 출근 후 퇴근 체크가 없는 직원. 평일 기본 퇴근은 22:30이다.
    renderCloseWizard([
      {
        ...GPS_COMPLETED_ROW,
        clockInAt: "2026-12-01T08:02:00.000Z",
        clockOutAt: null,
      },
    ]);

    const sent = await saveCorrection("퇴근 시간 직접 기입", (sheet) => {
      expect(within(sheet).getByDisplayValue("22:30")).toBeTruthy();
    });
    expect(sent).toMatchObject({
      clockInAt: "2026-12-01T08:02:00.000Z",
      clockOutAt: "2026-12-01T13:30:00.000Z",
    });
  });

  it("근무 예정 시각이 있으면 매장 기본값이 아니라 예정 시각을 채운다", () => {
    renderCloseWizard();

    fireEvent.click(screen.getByText("출·퇴근 직접 기입"));
    const sheet = screen.getByRole("dialog");
    expect(within(sheet).getByDisplayValue("17:00")).toBeTruthy();
    expect(within(sheet).getByDisplayValue("23:00")).toBeTruthy();
    expect(within(sheet).queryByDisplayValue("16:30")).toBeNull();
  });
});
