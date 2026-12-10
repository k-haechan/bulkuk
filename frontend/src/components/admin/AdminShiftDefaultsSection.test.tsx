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
import { AdminShiftDefaultsSection } from "./AdminShiftDefaultsSection";

const actions = vi.hoisted(() => ({
  updateDefaultShiftHoursAction: vi.fn(),
}));
const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }),
  unstable_rethrow: () => {},
}));

vi.mock("@/app/actions/staff", () => ({
  updateDefaultShiftHoursAction: actions.updateDefaultShiftHoursAction,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const LOADED = {
  status: "LOADED" as const,
  defaults: {
    weekday: { startMin: 1020, endMin: 1380 }, // 17:00 ~ 23:00
    weekend: { startMin: 1020, endMin: 1500 }, // 17:00 ~ 익일 01:00
  },
};

describe("AdminShiftDefaultsSection (Issue #80 기본 근무 시간)", () => {
  it("저장된 평일·주말 기본 근무 시간을 슬라이더 두 개로 보여 준다", () => {
    render(<AdminShiftDefaultsSection state={LOADED} onToast={vi.fn()} />);

    const weekday = screen.getByRole("group", { name: "평일 (월~금)" });
    const weekend = screen.getByRole("group", { name: "주말 (토·일)" });
    expect(within(weekday).getByText("17:00 ~ 23:00")).toBeTruthy();
    expect(within(weekend).getByText("17:00 ~ 익일 01:00")).toBeTruthy();
  });

  it("손잡이를 옮겨 저장하면 평일·주말 값을 함께 보내고 안내를 띄운다", async () => {
    actions.updateDefaultShiftHoursAction.mockResolvedValue({ ok: true });
    const onToast = vi.fn();
    render(<AdminShiftDefaultsSection state={LOADED} onToast={onToast} />);

    fireEvent.change(screen.getByLabelText("평일 출근 예정 시각"), {
      target: { value: "1080" }, // 18:00
    });
    fireEvent.change(screen.getByLabelText("주말 퇴근 예정 시각"), {
      target: { value: "1560" }, // 익일 02:00
    });
    fireEvent.click(screen.getByRole("button", { name: "기본 근무 시간 저장" }));

    await waitFor(() =>
      expect(actions.updateDefaultShiftHoursAction).toHaveBeenCalledWith({
        weekday: { startMin: 1080, endMin: 1380 },
        weekend: { startMin: 1020, endMin: 1560 },
      }),
    );
    await waitFor(() => expect(onToast).toHaveBeenCalledTimes(1));
    expect(onToast.mock.calls[0]?.[0]).toContain("18:00 ~ 23:00");
    expect(onToast.mock.calls[0]?.[0]).toContain("17:00 ~ 익일 02:00");
    expect(refresh).toHaveBeenCalled();
  });

  it("저장에 실패하면 이유를 보여 주고 안내는 띄우지 않는다", async () => {
    actions.updateDefaultShiftHoursAction.mockResolvedValue({
      ok: false,
      message: "기본 근무 시간을 저장하지 못했습니다. 잠시 후 다시 시도해 주세요.",
    });
    const onToast = vi.fn();
    render(<AdminShiftDefaultsSection state={LOADED} onToast={onToast} />);

    fireEvent.click(screen.getByRole("button", { name: "기본 근무 시간 저장" }));

    expect((await screen.findByRole("alert")).textContent).toContain(
      "기본 근무 시간을 저장하지 못했습니다",
    );
    expect(onToast).not.toHaveBeenCalled();
  });

  it("값을 읽지 못했으면 저장할 수 없고 다시 불러오기만 보여 준다", () => {
    render(
      <AdminShiftDefaultsSection
        state={{ status: "UNAVAILABLE" }}
        onToast={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert").textContent).toContain(
      "기본 근무 시간을 불러오지 못했어요",
    );
    expect(screen.queryByRole("button", { name: "기본 근무 시간 저장" })).toBeNull();
    expect(screen.queryAllByRole("slider")).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "다시 불러오기" }));
    expect(refresh).toHaveBeenCalled();
  });
});
