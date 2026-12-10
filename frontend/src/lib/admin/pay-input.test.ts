import { describe, expect, it } from "vitest";
import {
  HOURLY_WAGE_INPUT,
  MONTHLY_SALARY_INPUT,
  isAcceptedByNumberInput,
  missingPayAmountMessage,
} from "./pay-input";

describe("isAcceptedByNumberInput", () => {
  it("rejects values off the step grid anchored at min (the C-1 regression shape)", () => {
    // Arrange: the constraint that shipped before the fix
    const brokenConstraint = { min: 1, step: 100 };

    // Act & Assert
    expect(isAcceptedByNumberInput(12000, brokenConstraint)).toBe(false);
    expect(isAcceptedByNumberInput(12001, brokenConstraint)).toBe(true);
  });

  it("rejects values outside min and max", () => {
    expect(isAcceptedByNumberInput(0, { min: 1, step: 1 })).toBe(false);
    expect(isAcceptedByNumberInput(11, { min: 1, max: 10, step: 1 })).toBe(
      false,
    );
  });

  it("rejects non-finite values", () => {
    expect(isAcceptedByNumberInput(Number.NaN, { min: 1, step: 1 })).toBe(
      false,
    );
  });
});

describe("missingPayAmountMessage", () => {
  it("names the empty field by pay type", () => {
    expect(missingPayAmountMessage("HOURLY", "")).toBe("시급을 입력해 주세요.");
    expect(missingPayAmountMessage("MONTHLY", "  ")).toBe(
      "월급을 입력해 주세요.",
    );
  });

  it("leaves a filled field to the range checks", () => {
    expect(missingPayAmountMessage("HOURLY", "10030")).toBeNull();
    expect(missingPayAmountMessage("MONTHLY", "0")).toBeNull();
  });
});

describe("pay amount input constraints", () => {
  it("accepts hourly wages that are not multiples of 100", () => {
    for (const wage of [10030, 10320, 12000, 12345]) {
      expect(isAcceptedByNumberInput(wage, HOURLY_WAGE_INPUT)).toBe(true);
    }
  });

  it("accepts monthly salaries that are not multiples of 10,000", () => {
    for (const salary of [2096270, 2800000, 3333333]) {
      expect(isAcceptedByNumberInput(salary, MONTHLY_SALARY_INPUT)).toBe(true);
    }
  });

  it("keeps the same bounds the server validation enforces", () => {
    expect(isAcceptedByNumberInput(0, HOURLY_WAGE_INPUT)).toBe(false);
    expect(isAcceptedByNumberInput(1_000_001, HOURLY_WAGE_INPUT)).toBe(false);
    expect(isAcceptedByNumberInput(0, MONTHLY_SALARY_INPUT)).toBe(false);
    expect(isAcceptedByNumberInput(50_000_001, MONTHLY_SALARY_INPUT)).toBe(
      false,
    );
  });
});
