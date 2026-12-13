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
import { FALLBACK_SHIFT_TIME_DEFAULTS } from "@/lib/shifts/time-range";
import type { UserRole } from "@/types/auth";
import {
  OperationsClient,
  type UnlinkedAttendanceItem,
  type VoidedAttendanceItem,
  type VoidedListState,
} from "./OperationsClient";

const actions = vi.hoisted(() => ({
  adjustAttendanceAction: vi.fn(),
}));
const routerRefresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: routerRefresh, push: vi.fn(), replace: vi.fn() }),
  unstable_rethrow: () => {},
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("@/app/actions/operations", () => ({
  adjustAttendanceAction: actions.adjustAttendanceAction,
  openStoreAction: vi.fn(),
}));

vi.mock("@/components/attendance/AttendanceSheet", () => ({
  AttendanceSheet: () => null,
}));

// 오픈 없이 지난 12월 1일, 17:05 출근 · 23:10 퇴근 기록을 미근무로 확인해 둔 시급제 크루.
const VOIDED: VoidedAttendanceItem = {
  id: "att-kim",
  profileId: "p-kim",
  staffName: "김크루",
  businessDate: "2026-12-01",
  clockInAt: "2026-12-01T08:05:00.000Z",
  clockOutAt: "2026-12-01T14:10:00.000Z",
  breakMinutes: null,
  payType: "HOURLY",
  defaultBreakMinutes: 30,
  isPayrollLocked: false,
  voidReason: "매장 휴무 · 미근무 오작동",
  voidedByName: "김사장",
};

function renderOperations(
  role: UserRole,
  voided: VoidedAttendanceItem[] = [VOIDED],
  voidedList: VoidedListState = {
    status: "loaded",
    total: voided.length,
    page: 1,
    pageCount: voided.length > 0 ? 1 : 0,
    initiallyOpen: false,
  },
  unlinked: { items?: UnlinkedAttendanceItem[]; failed?: boolean } = {},
) {
  render(
    <OperationsClient
      role={role}
      storeName="벌컥"
      allowedRadiusM={40}
      currentBusinessDate="2026-12-08"
      prevUnclosedDate={null}
      prevHandover={null}
      todayOp={null}
      openManuals={[]}
      todayShifts={[]}
      myAttendance={null}
      hasClockedInToday={false}
      unlinkedNoOpenAttendances={unlinked.items ?? []}
      unlinkedListFailed={unlinked.failed ?? false}
      voidedNoOpenAttendances={voided}
      voidedList={voidedList}
      shiftTimeDefaults={FALLBACK_SHIFT_TIME_DEFAULTS}
    />,
  );
}

beforeEach(() => {
  // 12월 8일 20:00 KST.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-08T11:00:00.000Z"));
  actions.adjustAttendanceAction.mockResolvedValue({ ok: true });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("오픈·마감 화면: 미근무로 확인한 출근 기록 복구 (Issue #64)", () => {
  it("사장·매니저에게 미근무 확인 기록과 확인 사유를 보여 주고 실제 근무로 복구한다", async () => {
    renderOperations("MANAGER");

    const row = screen.getByText("김크루").closest("li") as HTMLElement;
    expect(within(row).getByText(/김사장 확인 · 사유: 매장 휴무 · 미근무 오작동/)).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "실제 근무로 복구" }));

    const sheet = screen.getByRole("dialog");
    // 복구는 항상 실제 근무다. 미근무를 다시 고르는 선택은 없다.
    expect(within(sheet).queryByRole("button", { name: "미근무 · 무효 처리" })).toBeNull();
    expect(within(sheet).getByText(/미근무 확인 사유: 매장 휴무 · 미근무 오작동/)).toBeTruthy();
    // 실제 기록이 우선이다: 남아 있던 출퇴근 시각과 급여 조건의 기본 휴게를 채운다.
    expect(within(sheet).getByDisplayValue("17:05")).toBeTruthy();
    expect(within(sheet).getByDisplayValue("23:10")).toBeTruthy();
    expect(within(sheet).getByDisplayValue("30")).toBeTruthy();

    fireEvent.click(within(sheet).getByRole("button", { name: "미근무 처리 착오" }));
    fireEvent.click(within(sheet).getByRole("button", { name: "실제 근무로 복구하기" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    expect(actions.adjustAttendanceAction).toHaveBeenCalledTimes(1);
    expect(actions.adjustAttendanceAction).toHaveBeenCalledWith({
      targetProfileId: "p-kim",
      businessDate: "2026-12-01",
      clockInAt: "2026-12-01T08:05:00.000Z",
      clockOutAt: "2026-12-01T14:10:00.000Z",
      breakMinutes: 30,
      reason: "미근무 처리 착오",
      noOpenResolution: "WORKED",
    });
    expect(screen.getByText("김크루님의 미근무 기록을 실제 근무로 복구했어요.")).toBeTruthy();
  });

  it("사유 없이는 저장할 수 없다", () => {
    renderOperations("OWNER");

    fireEvent.click(screen.getByRole("button", { name: "실제 근무로 복구" }));
    const submit = within(screen.getByRole("dialog")).getByRole("button", {
      name: "실제 근무로 복구하기",
    }) as HTMLButtonElement;

    expect(submit.disabled).toBe(true);
    expect(actions.adjustAttendanceAction).not.toHaveBeenCalled();
  });

  it("급여를 확정한 달의 기록은 복구 버튼 대신 잠금을 보여 준다", () => {
    renderOperations("OWNER", [{ ...VOIDED, isPayrollLocked: true }]);

    expect(screen.getByText("급여 확정 잠금")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "실제 근무로 복구" })).toBeNull();
  });

  it("크루에게는 목록을 보여 주지 않는다", () => {
    renderOperations("CREW");

    expect(screen.queryByText("미근무로 확인한 출근 기록")).toBeNull();
    expect(screen.queryByRole("button", { name: "실제 근무로 복구" })).toBeNull();
  });

  it("퇴근 기록이 없으면 그 영업일의 매장 기본 퇴근 시각을 채운다", () => {
    // 12월 1일은 화요일이다. 평일 기본 퇴근은 23:00.
    renderOperations("OWNER", [{ ...VOIDED, clockOutAt: null }]);

    fireEvent.click(screen.getByRole("button", { name: "실제 근무로 복구" }));
    const sheet = screen.getByRole("dialog");

    expect(within(sheet).getByDisplayValue("17:05")).toBeTruthy();
    expect(within(sheet).getByDisplayValue("23:00")).toBeTruthy();
  });
});

describe("오픈·마감 화면: 미근무로 확인한 출근 기록 목록의 페이지와 조회 실패 (Issue #64)", () => {
  it("전체 건수와 페이지를 보여 주고 앞뒤 30건으로 이동하는 링크를 둔다", () => {
    renderOperations("OWNER", [VOIDED], {
      status: "loaded",
      total: 65,
      page: 2,
      pageCount: 3,
      initiallyOpen: true,
    });

    // 건수는 이 페이지의 행 수(1)가 아니라 전체 건수다.
    expect(screen.getByText("65건")).toBeTruthy();
    expect(screen.getByText("2 / 3 페이지")).toBeTruthy();
    expect(
      screen.getByRole("link", { name: "더 최근 기록" }).getAttribute("href"),
    ).toBe("/operations?voidPage=1");
    expect(
      screen.getByRole("link", { name: "더 오래된 기록" }).getAttribute("href"),
    ).toBe("/operations?voidPage=3");
    // 페이지를 옮겨 온 화면은 목록을 펼친 채로 보여 준다.
    expect(
      (screen.getByText("미근무로 확인한 출근 기록").closest("details") as HTMLDetailsElement)
        .open,
    ).toBe(true);
  });

  it("첫 페이지에는 더 최근 기록 링크가, 마지막 페이지에는 더 오래된 기록 링크가 없다", () => {
    renderOperations("OWNER", [VOIDED], {
      status: "loaded",
      total: 31,
      page: 1,
      pageCount: 2,
      initiallyOpen: false,
    });
    expect(screen.queryByRole("link", { name: "더 최근 기록" })).toBeNull();
    expect(screen.getByRole("link", { name: "더 오래된 기록" })).toBeTruthy();
    cleanup();

    renderOperations("OWNER", [VOIDED], {
      status: "loaded",
      total: 31,
      page: 2,
      pageCount: 2,
      initiallyOpen: true,
    });
    expect(screen.getByRole("link", { name: "더 최근 기록" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "더 오래된 기록" })).toBeNull();
  });

  it("한 페이지에 다 들어가면 페이지 이동을 보여 주지 않는다", () => {
    renderOperations("OWNER");

    expect(screen.queryByText(/페이지$/)).toBeNull();
    expect(screen.queryByRole("link", { name: "더 오래된 기록" })).toBeNull();
  });

  it("조회에 실패하면 빈 목록처럼 숨기지 않고 실패를 알리며 다시 불러올 수 있다", () => {
    renderOperations("MANAGER", [], { status: "failed" });

    const alert = screen.getByRole("alert");
    expect(
      within(alert).getByText("미근무로 확인한 출근 기록을 불러오지 못했어요"),
    ).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: "다시 불러오기" }));
    expect(routerRefresh).toHaveBeenCalledTimes(1);
  });

  it("기록이 한 건도 없으면 목록도 실패 안내도 보여 주지 않는다", () => {
    renderOperations("OWNER", []);

    expect(screen.queryByText("미근무로 확인한 출근 기록")).toBeNull();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("크루에게는 조회 실패 안내도 보여 주지 않는다", () => {
    renderOperations("CREW", [], { status: "failed" });

    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("오픈·마감 화면: 미연결 출근 기록 목록의 조회 실패 (Issue #64)", () => {
  // 오픈 없이 지난 12월 2일의 아직 확인하지 않은 출근 기록.
  const UNLINKED: UnlinkedAttendanceItem = {
    id: "att-lee",
    profileId: "p-lee",
    staffName: "이크루",
    businessDate: "2026-12-02",
    clockInAt: "2026-12-02T08:00:00.000Z",
    clockOutAt: null,
    payType: "HOURLY",
    defaultBreakMinutes: 30,
    isPayrollLocked: false,
  };
  const LOADED_EMPTY: VoidedListState = {
    status: "loaded",
    total: 0,
    page: 1,
    pageCount: 0,
    initiallyOpen: false,
  };
  const UNLINKED_HEADING = "관리자 확인 필요 · 오픈 없이 지난 미연결 출근 기록";

  it("조회가 성공하면 확인이 필요한 출근 기록을 보여 준다", () => {
    renderOperations("MANAGER", [], LOADED_EMPTY, { items: [UNLINKED] });

    expect(screen.getByText(UNLINKED_HEADING)).toBeTruthy();
    expect(screen.getByText("이크루")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("사장 제외·급여 확정 잠금을 보장할 수 없으면 보정할 수 있는 목록 대신 다시 불러오기를 안내한다", () => {
    // 페이지가 행을 넘겼더라도 실패 상태에서는 그리지 않는다.
    renderOperations("MANAGER", [], LOADED_EMPTY, {
      items: [UNLINKED],
      failed: true,
    });

    expect(screen.queryByText(UNLINKED_HEADING)).toBeNull();
    expect(screen.queryByText("이크루")).toBeNull();
    const alert = screen.getByRole("alert");
    expect(
      within(alert).getByText("확인이 필요한 출근 기록을 불러오지 못했어요"),
    ).toBeTruthy();
    fireEvent.click(within(alert).getByRole("button", { name: "다시 불러오기" }));
    expect(routerRefresh).toHaveBeenCalledTimes(1);
  });

  it("두 목록이 함께 실패하면 안내를 하나로 보여 준다", () => {
    renderOperations("OWNER", [], { status: "failed" }, { failed: true });

    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(
      screen.getByText(
        "확인이 필요한 출근 기록과 미근무로 확인한 출근 기록을 불러오지 못했어요",
      ),
    ).toBeTruthy();
  });

  it("크루에게는 미연결 목록의 실패 안내를 보여 주지 않는다", () => {
    renderOperations("CREW", [], LOADED_EMPTY, { failed: true });

    expect(screen.queryByRole("alert")).toBeNull();
  });
});
