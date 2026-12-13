// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AdminPanelClient } from "./AdminPanelClient";

const actions = vi.hoisted(() => ({
  createStaffProfileAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  unstable_rethrow: () => {},
}));

vi.mock("@/app/actions/staff", () => ({
  createStaffProfileAction: actions.createStaffProfileAction,
  reissueInviteCodeAction: vi.fn(),
  updateStaffPayProfileAction: vi.fn(),
  updateStaffNameAction: vi.fn(),
  deactivateStaffAction: vi.fn(),
  updateStoreSettingsAction: vi.fn(),
}));

vi.mock("@/app/actions/payroll", () => ({
  confirmPayrollAction: vi.fn(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function openCreateForm() {
  render(
    <AdminPanelClient
      actorProfileId="p-owner"
      storeName="테스트 매장"
      staff={[]}
      defaultStartedOn="2026-12-14"
      initialTab="staff"
      payrollData={{
        status: "LOADED",
        selectedMonth: "2026-11",
        availableMonths: ["2026-11"],
        isConfirmable: false,
        isConfirmed: false,
        confirmedAt: null,
        rows: [],
      }}
      storeSettings={{
        status: "LOADED",
        settings: { latitude: 37.5, longitude: 127.1, allowedRadiusM: 40 },
      }}
      shiftDefaults={{
        status: "LOADED",
        defaults: {
          weekday: { startMin: 1020, endMin: 1380 },
          weekend: { startMin: 1020, endMin: 1500 },
        },
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: /직원 등록/ }));
  fireEvent.change(screen.getByLabelText(/이름/), {
    target: { value: "새직원" },
  });
}

function submitButton(): HTMLButtonElement {
  return screen.getByRole("button", { name: "직원 등록 및 6자리 코드 발급" });
}

function describedBy(input: HTMLElement): string | null {
  const id = input.getAttribute("aria-describedby");
  return id ? (document.getElementById(id)?.textContent ?? null) : null;
}

describe("직원 등록 폼의 급여 금액 (Issue #63 결정 10)", () => {
  it("시급 칸을 비운 채 열고, 금액처럼 보이는 예시도 넣지 않는다", () => {
    openCreateForm();

    const wage = screen.getByLabelText(/기본 시급/) as HTMLInputElement;
    expect(wage.value).toBe("");
    expect(wage.placeholder).not.toMatch(/\d/);
  });

  it("월급제로 바꿔도 월급 칸이 비어 있다", () => {
    openCreateForm();

    fireEvent.click(screen.getByRole("radio", { name: /월급제/ }));

    const salary = screen.getByLabelText(/고정 월급/) as HTMLInputElement;
    expect(salary.value).toBe("");
    expect(salary.placeholder).not.toMatch(/\d/);
  });

  it("시급을 비운 채 저장하면 시급 칸 옆에 안내를 띄우고 등록하지 않는다", () => {
    openCreateForm();

    fireEvent.click(submitButton());

    const wage = screen.getByLabelText(/기본 시급/);
    expect(describedBy(wage)).toBe("시급을 입력해 주세요.");
    expect(wage.getAttribute("aria-invalid")).toBe("true");
    expect(actions.createStaffProfileAction).not.toHaveBeenCalled();
  });

  it("월급을 비운 채 저장하면 월급 칸 옆에 안내를 띄우고 등록하지 않는다", () => {
    openCreateForm();
    fireEvent.click(screen.getByRole("radio", { name: /월급제/ }));

    fireEvent.click(submitButton());

    expect(describedBy(screen.getByLabelText(/고정 월급/))).toBe(
      "월급을 입력해 주세요.",
    );
    expect(actions.createStaffProfileAction).not.toHaveBeenCalled();
  });

  it("금액을 입력하면 안내가 사라지고 입력한 금액으로 등록한다", async () => {
    actions.createStaffProfileAction.mockResolvedValue({
      ok: true,
      profileId: "p-new",
      inviteCode: "AB34CD",
      expiresAt: "2026-12-17T12:00:00.000Z",
    });
    openCreateForm();
    fireEvent.click(submitButton());

    const wage = screen.getByLabelText(/기본 시급/);
    fireEvent.change(wage, { target: { value: "10030" } });
    expect(describedBy(wage)).toBeNull();
    fireEvent.click(submitButton());

    await waitFor(() =>
      expect(actions.createStaffProfileAction).toHaveBeenCalledTimes(1),
    );
    expect(actions.createStaffProfileAction).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "새직원",
        payType: "HOURLY",
        hourlyWage: 10030,
        monthlySalary: null,
      }),
    );
  });
});
