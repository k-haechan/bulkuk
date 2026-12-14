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

describe("직원 등록 폼의 이름 검증 (Issue #92 O-05)", () => {
  it("이름에 공백만 넣고 저장하면 이름 칸 아래에 안내를 띄우고 등록하지 않는다", () => {
    openCreateForm();
    fireEvent.change(screen.getByLabelText(/이름/), {
      target: { value: "   " },
    });
    fireEvent.change(screen.getByLabelText(/기본 시급/), {
      target: { value: "10000" },
    });

    fireEvent.click(submitButton());

    const nameInput = screen.getByLabelText(/이름/);
    expect(describedBy(nameInput)).toBe("직원 이름은 1~20자로 입력해 주세요.");
    expect(nameInput.getAttribute("aria-invalid")).toBe("true");
    expect(actions.createStaffProfileAction).not.toHaveBeenCalled();
  });

  it("이름과 금액을 함께 비우면 두 칸의 안내를 함께 띄운다", () => {
    openCreateForm();
    fireEvent.change(screen.getByLabelText(/이름/), { target: { value: "" } });

    fireEvent.click(submitButton());

    expect(describedBy(screen.getByLabelText(/이름/))).toBe(
      "직원 이름은 1~20자로 입력해 주세요.",
    );
    expect(describedBy(screen.getByLabelText(/기본 시급/))).toBe(
      "시급을 입력해 주세요.",
    );
    expect(actions.createStaffProfileAction).not.toHaveBeenCalled();
  });

  it("이름을 다시 입력하면 안내가 사라진다", () => {
    openCreateForm();
    fireEvent.change(screen.getByLabelText(/이름/), { target: { value: " " } });
    fireEvent.click(submitButton());

    fireEvent.change(screen.getByLabelText(/이름/), {
      target: { value: "새직원" },
    });

    expect(screen.getByLabelText(/이름/).getAttribute("aria-invalid")).toBeNull();
  });
});

describe("급여 조정 금액 입력란 (Issue #92)", () => {
  it("조정한 적이 없으면 0 대신 빈칸으로 연다", () => {
    render(
      <AdminPanelClient
        actorProfileId="p-owner"
        storeName="테스트 매장"
        staff={[]}
        defaultStartedOn="2026-12-14"
        initialTab="pay"
        payrollData={{
          status: "LOADED",
          selectedMonth: "2026-11",
          availableMonths: ["2026-11"],
          isConfirmable: false,
          isConfirmed: false,
          confirmedAt: null,
          rows: [
            {
              profileId: "p-crew",
              name: "김크루",
              role: "CREW",
              isActive: true,
              employmentStartedOn: "2026-10-01",
              employmentEndedOn: null,
              payType: "HOURLY",
              totalWorkMinutes: 600,
              workedDays: 2,
              adjustedCount: 0,
              basePay: 100000,
              confirmedAdjustmentAmount: 0,
              confirmedAdjustmentNote: null,
              confirmedTotalPay: null,
              missingPayTerm: false,
            },
          ],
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

    fireEvent.click(screen.getByRole("button", { name: /조정 \(\+\/-\)/ }));

    const amount = screen.getByLabelText(/조정 금액/) as HTMLInputElement;
    expect(amount.value).toBe("");
  });
});
