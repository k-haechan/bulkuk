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
import {
  ShiftsClient,
  type ShiftItemData,
  type ShiftStaffOption,
} from "./ShiftsClient";

const actions = vi.hoisted(() => ({
  updateShiftAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  unstable_rethrow: () => {},
}));

vi.mock("@/app/actions/shifts", () => ({
  createShiftAction: vi.fn(),
  deleteShiftAction: vi.fn(),
  requestShiftChangeAction: vi.fn(),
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
      target: { value: "23:30" },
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
