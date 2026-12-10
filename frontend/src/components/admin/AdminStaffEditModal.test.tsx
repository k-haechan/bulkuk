// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AdminStaffItem } from "@/lib/admin/staff-list";
import { AdminStaffEditModal } from "./AdminStaffEditModal";

const actions = vi.hoisted(() => ({
  updateStaffPayProfileAction: vi.fn(),
  updateStaffNameAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  unstable_rethrow: () => {},
}));

vi.mock("@/app/actions/staff", () => ({
  updateStaffPayProfileAction: actions.updateStaffPayProfileAction,
  updateStaffNameAction: actions.updateStaffNameAction,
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

describe("직원 수정 모달의 이름 (Issue #63 결정 9)", () => {
  const NAME_MESSAGE = "직원 이름은 1~20자로 입력해 주세요.";

  function nameInput(): HTMLInputElement {
    return screen.getByLabelText("이름") as HTMLInputElement;
  }

  function rename(value: string) {
    fireEvent.change(nameInput(), { target: { value } });
  }

  it("이름 칸에 지금 이름을 채워 둔다", () => {
    openModal(crew());

    expect(nameInput().value).toBe("김크루");
  });

  it("이름을 고쳐 저장하면 앞뒤 공백을 뺀 새 이름으로 저장하고 새 이름으로 알린다", async () => {
    actions.updateStaffPayProfileAction.mockResolvedValue({ ok: true });
    actions.updateStaffNameAction.mockResolvedValue({ ok: true });
    const { onSuccess } = openModal(crew());

    rename("  김크루정 ");
    save();

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(actions.updateStaffNameAction).toHaveBeenCalledWith({
      targetProfileId: "22222222-2222-2222-2222-222222222203",
      name: "김크루정",
    });
    expect(onSuccess.mock.calls[0]?.[0]).toBe("김크루정님의 이름을 바꿨어요.");
  });

  it("이름과 입사일을 함께 고치면 둘 다 바꿨다고 알린다", async () => {
    actions.updateStaffPayProfileAction.mockResolvedValue({ ok: true });
    actions.updateStaffNameAction.mockResolvedValue({ ok: true });
    const { onSuccess } = openModal(crew());

    rename("김크루정");
    fireEvent.change(screen.getByLabelText(/입사일/), {
      target: { value: "2026-10-02" },
    });
    save();

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(onSuccess.mock.calls[0]?.[0]).toBe(
      "김크루정님의 이름과 급여·재직 정보를 업데이트했어요.",
    );
  });

  it("퇴사 처리된 직원의 이름도 고칠 수 있다", async () => {
    actions.updateStaffPayProfileAction.mockResolvedValue({ ok: true });
    actions.updateStaffNameAction.mockResolvedValue({ ok: true });
    const { onSuccess } = openModal(
      crew({ isActive: false, employmentEndedOn: "2026-12-10" }),
    );

    rename("박퇴사");
    save();

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(actions.updateStaffNameAction).toHaveBeenCalledWith(
      expect.objectContaining({ name: "박퇴사" }),
    );
  });

  it("이름을 그대로 두면 이름은 저장하지 않는다", async () => {
    actions.updateStaffPayProfileAction.mockResolvedValue({ ok: true });
    const { onSuccess } = openModal(crew());

    save();

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(actions.updateStaffNameAction).not.toHaveBeenCalled();
  });

  it.each([
    ["공백뿐인", "   "],
    ["21자", "가".repeat(21)],
  ])("%s 이름은 이름 칸 옆에 안내를 띄우고 아무것도 저장하지 않는다", (_label, value) => {
    openModal(crew());

    rename(value);
    save();

    expect(describedBy(nameInput())).toBe(NAME_MESSAGE);
    expect(nameInput().getAttribute("aria-invalid")).toBe("true");
    expect(actions.updateStaffPayProfileAction).not.toHaveBeenCalled();
    expect(actions.updateStaffNameAction).not.toHaveBeenCalled();
  });

  it("급여·재직 정보 저장이 실패하면 이름도 바꾸지 않는다", async () => {
    actions.updateStaffPayProfileAction.mockResolvedValue({
      ok: false,
      message: "이미 급여가 확정된 달에 걸리는 날짜입니다.",
    });
    const { onSuccess } = openModal(crew());

    rename("김크루정");
    save();

    expect(
      await screen.findByText("이미 급여가 확정된 달에 걸리는 날짜입니다."),
    ).toBeTruthy();
    expect(actions.updateStaffNameAction).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("이름 저장이 실패하면 이름을 바꾸지 못했다고 알리고 창을 닫지 않는다", async () => {
    actions.updateStaffPayProfileAction.mockResolvedValue({ ok: true });
    actions.updateStaffNameAction.mockResolvedValue({
      ok: false,
      message: "비활성화된 계정으로는 요청할 수 없습니다.",
    });
    const { onSuccess } = openModal(crew());

    rename("김크루정");
    save();

    expect(
      await screen.findByText(
        "이름은 바꾸지 못했어요. 비활성화된 계정으로는 요청할 수 없습니다.",
      ),
    ).toBeTruthy();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});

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
