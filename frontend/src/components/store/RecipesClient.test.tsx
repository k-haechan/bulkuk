// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EditableRecipe } from "./RecipeEditorSheet";
import { RecipesClient } from "./RecipesClient";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  unstable_rethrow: () => {},
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("@/app/actions/recipes", () => ({
  createRecipeAction: vi.fn(),
  updateRecipeAction: vi.fn(),
}));

vi.mock("@/app/actions/uploads", () => ({
  discardUnsavedUploadAction: vi.fn(),
}));

afterEach(cleanup);

function recipe(
  id: string,
  category: EditableRecipe["category"],
  name: string,
): EditableRecipe {
  return {
    id,
    category,
    name,
    description: `${name} 설명`,
    ingredients: [],
    displayOrder: 0,
    imagePath: null,
    imageUrl: null,
  };
}

function categoryBadge(recipeName: string, label: string): HTMLElement {
  const card = screen.getByRole("link", { name: new RegExp(recipeName) });
  return within(card).getByText(label);
}

describe("RecipesClient 카테고리 배지 색 (PRD M1-F8, Issue #56)", () => {
  it("음식 배지는 슬레이트, 주류 배지는 앰버로 표시한다", () => {
    render(
      <RecipesClient
        storeName="벌컥"
        storeId="store-1"
        isOwner={false}
        pendingSuppliesCount={0}
        recipes={[
          recipe("r-drink", "DRINK", "퍼펙트 푸어"),
          recipe("r-food", "FOOD", "가라아게"),
        ]}
      />,
    );

    // 슬레이트 = DESIGN.md Slate Blue (#36454c / #c4d3dd)
    const food = categoryBadge("가라아게", "음식");
    expect(food.className).toContain("text-[#c4d3dd]");
    expect(food.className).not.toContain("text-[#ffd283]");

    const drink = categoryBadge("퍼펙트 푸어", "주류");
    expect(drink.className).toContain("text-[#ffd283]");
  });
});
