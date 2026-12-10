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
import type { UserRole } from "@/types/auth";
import { SuppliesClient, type SupplyItemData } from "./SuppliesClient";

const actions = vi.hoisted(() => ({
  updateSupplyRequestAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  unstable_rethrow: () => {},
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("@/app/actions/supplies", () => ({
  createSupplyRequestAction: vi.fn(),
  deleteSupplyRequestAction: vi.fn(),
  markSupplyPurchasedAction: vi.fn(),
  reopenSupplyRequestAction: vi.fn(),
  updateSupplyRequestAction: actions.updateSupplyRequestAction,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const PURCHASED_ITEM: SupplyItemData = {
  id: "supply-purchased",
  itemName: "생맥주 컵",
  quantityNote: "2박스",
  urgency: "NORMAL",
  status: "PURCHASED",
  requestedById: "p-crew",
  requestedByName: "크루",
  createdAt: "2026-12-01T09:00:00.000Z",
  purchasedByName: "매니저",
  purchasedAt: "2026-12-02T09:00:00.000Z",
};

function renderAs(role: UserRole) {
  render(
    <SuppliesClient
      storeName="벌컥"
      actorProfileId={role === "CREW" ? "p-crew" : `p-${role.toLowerCase()}`}
      actorRole={role}
      // 구매 필요 목록을 비워 두어 그 목록의 [수정] 버튼과 섞이지 않게 한다.
      neededItems={[]}
      purchasedItems={[PURCHASED_ITEM]}
    />,
  );
  fireEvent.click(screen.getByText(/구매 완료 내역/));
  const row = screen.getByText(/생맥주 컵/).closest("li");
  if (!row) throw new Error("구매 완료 목록에서 물품 행을 찾지 못했습니다.");
  // 접힌 아코디언을 펼친 상태에서 버튼을 본다.
  expect(row.closest("details")?.open).toBe(true);
  return row;
}

describe("SuppliesClient 구매 완료 물품 수정 (PRD M1-F10, Issue #56)", () => {
  it("사장은 구매 완료 물품을 열어 물품명·수량 메모·긴급 여부를 고쳐 저장할 수 있다", async () => {
    actions.updateSupplyRequestAction.mockResolvedValue({
      ok: true,
      id: PURCHASED_ITEM.id,
    });
    const row = renderAs("OWNER");

    fireEvent.click(within(row).getByRole("button", { name: "완료 이력 수정" }));

    const dialog = screen.getByRole("dialog");
    const [nameInput, noteInput] = within(dialog).getAllByRole("textbox");
    expect(nameInput).toHaveProperty("value", "생맥주 컵");
    expect(noteInput).toHaveProperty("value", "2박스");

    fireEvent.change(nameInput!, { target: { value: "생맥주 잔" } });
    fireEvent.change(noteInput!, { target: { value: "3박스" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "긴급" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "수정 저장" }));

    await waitFor(() =>
      expect(actions.updateSupplyRequestAction).toHaveBeenCalledWith({
        id: PURCHASED_ITEM.id,
        itemName: "생맥주 잔",
        quantityNote: "3박스",
        urgency: "URGENT",
      }),
    );
  });

  it("매니저에게는 구매 완료 물품의 되돌리기 버튼만 있고 수정 버튼은 없다", () => {
    const row = renderAs("MANAGER");
    expect(
      within(row).getByRole("button", { name: /다시 필요로 되돌리기/ }),
    ).toBeTruthy();
    expect(within(row).queryByRole("button", { name: /수정/ })).toBeNull();
  });

  it("크루에게는 구매 완료 물품의 수정 버튼이 없다", () => {
    const row = renderAs("CREW");
    expect(within(row).queryByRole("button", { name: /수정/ })).toBeNull();
  });
});
