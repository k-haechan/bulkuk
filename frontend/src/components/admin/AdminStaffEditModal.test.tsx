// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminStaffItem } from "@/lib/admin/staff-list";
import { AdminStaffEditModal } from "./AdminStaffEditModal";

const actions = vi.hoisted(() => ({
  updateStaffPayProfileAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  unstable_rethrow: () => {},
}));

vi.mock("@/app/actions/staff", () => ({
  updateStaffPayProfileAction: actions.updateStaffPayProfileAction,
  deactivateStaffAction: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const TODAY = "2026-12-14";

function crew(overrides: Partial<AdminStaffItem> = {}): AdminStaffItem {
  return {
    id: "22222222-2222-2222-2222-222222222203",
    name: "김크루",
    role: "CREW",
    isActive: true,
    isLinked: true,
    employmentStartedOn: "2026-10-01",
    employmentEndedOn: null,
    payTerm: {
      effectiveFrom: "2026-10-01",
      payType: "HOURLY",
      hourlyWage: 10030,
      monthlySalary: null,
      roundingUnit: 10,
      defaultBreakMinutes: 0,
    },
    upcomingPayTerm: null,
    activeInvite: null,
    hasExpiredOrUsedInvite: false,
    ...overrides,
  };
}

function openModal(member: AdminStaffItem) {
  const onSuccess = vi.fn();
  render(
    <AdminStaffEditModal
      member={member}
      todayBusinessDate={TODAY}
      onClose={vi.fn()}
      onSuccess={onSuccess}
    />,
  );
  return { onSuccess };
}

function save() {
  fireEvent.click(screen.getByRole("button", { name: "직원 정보 저장" }));
}

function describedBy(input: HTMLElement): string | null {
  const id = input.getAttribute("aria-describedby");
  return id ? (document.getElementById(id)?.textContent ?? null) : null;
}

describe("직원 수정 모달의 새 급여 조건 금액 (Issue #63 결정 10)", () => {
  it("시급제 직원을 월급제로 바꾸면 월급 칸이 비어 있다", () => {
    openModal(crew());

    fireEvent.click(screen.getByLabelText(/새 급여 조건/));
    fireEvent.click(screen.getByRole("button", { name: /월급제/ }));

    const salary = screen.getByLabelText(/고정 월급/) as HTMLInputElement;
    expect(salary.value).toBe("");
    expect(salary.placeholder).not.toMatch(/\d/);
  });

  it("급여 조건이 없는 직원은 시급 칸이 비어 있다", () => {
    openModal(crew({ payTerm: null }));

    fireEvent.click(screen.getByLabelText(/새 급여 조건/));

    const wage = screen.getByLabelText(/^시급/) as HTMLInputElement;
    expect(wage.value).toBe("");
  });

  it("지금 적용 중인 시급은 그대로 채워 둔다", () => {
    openModal(crew());

    fireEvent.click(screen.getByLabelText(/새 급여 조건/));

    expect((screen.getByLabelText(/^시급/) as HTMLInputElement).value).toBe(
      "10030",
    );
  });

  it("금액을 비운 채 저장하면 그 칸 옆에 안내를 띄우고 저장하지 않는다", () => {
    openModal(crew());
    fireEvent.click(screen.getByLabelText(/새 급여 조건/));
    fireEvent.click(screen.getByRole("button", { name: /월급제/ }));

    save();

    expect(describedBy(screen.getByLabelText(/고정 월급/))).toBe(
      "월급을 입력해 주세요.",
    );
    expect(actions.updateStaffPayProfileAction).not.toHaveBeenCalled();
  });
});
