import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  HOURLY_WAGE_INPUT,
  MONTHLY_SALARY_INPUT,
  isAcceptedByNumberInput,
} from "./pay-input";

/**
 * Regression guard for GitHub Issue #33 · C-1.
 *
 * C-1: the pay amount fields paired `min={1}` with `step={100}`, so the browser
 * rejected ordinary amounts (12000 is not `1 + n * 100`) and blocked the submit
 * before any handler ran. No unit test saw it because the defect lived in JSX
 * attributes. This repository has no browser test runner, so this file reads
 * the admin components' source instead: it finds every `<input type="number">`,
 * requires each one to be classified below, and applies the browser's
 * range/step rule to the attributes that are actually written in the JSX.
 * Hardcoding a literal in a component, or adding an unclassified number input,
 * fails here.
 */

const ADMIN_COMPONENTS_DIR = resolve(
  import.meta.dirname,
  "../../components/admin",
);
const PAY_INPUT_MODULE = "@/lib/admin/pay-input";

const PAY_CONSTANTS = { HOURLY_WAGE_INPUT, MONTHLY_SALARY_INPUT } as const;
type PayConstantName = keyof typeof PAY_CONSTANTS;

type Classification =
  /** Pay amount field: must take min/max/step from the shared constant. */
  | { kind: "pay"; constant: PayConstantName; amounts: readonly number[] }
  /** Signed month-end adjustment in won. */
  | { kind: "adjustment"; amounts: readonly number[] }
  /** Not a money amount (minutes, coordinates). Listed so nothing is skipped. */
  | { kind: "other" };

const HOURLY_AMOUNTS = [10_030, 10_320, 12_000] as const;
const MONTHLY_AMOUNTS = [2_800_000, 1_354_838, 2_096_270] as const;
const ADJUSTMENT_AMOUNTS = [
  10_030, 10_320, 12_000, 2_800_000, 1_354_838, -50_000, -12_345, 0,
] as const;

/** Key: `<file>#<expression bound to value>`. */
const NUMBER_INPUTS: Record<string, Classification> = {
  // 직원 등록 폼
  "AdminPanelClient.tsx#hourlyWage": {
    kind: "pay",
    constant: "HOURLY_WAGE_INPUT",
    amounts: HOURLY_AMOUNTS,
  },
  "AdminPanelClient.tsx#monthlySalary": {
    kind: "pay",
    constant: "MONTHLY_SALARY_INPUT",
    amounts: MONTHLY_AMOUNTS,
  },
  "AdminPanelClient.tsx#defaultBreakMinutes": { kind: "other" },
  // 직원 정보 수정 모달
  "AdminStaffEditModal.tsx#hourlyWage": {
    kind: "pay",
    constant: "HOURLY_WAGE_INPUT",
    amounts: HOURLY_AMOUNTS,
  },
  "AdminStaffEditModal.tsx#monthlySalary": {
    kind: "pay",
    constant: "MONTHLY_SALARY_INPUT",
    amounts: MONTHLY_AMOUNTS,
  },
  "AdminStaffEditModal.tsx#defaultBreakMinutes": { kind: "other" },
  // 월말 급여 조정 모달
  "AdminPayrollTab.tsx#adjAmountInput": {
    kind: "adjustment",
    amounts: ADJUSTMENT_AMOUNTS,
  },
  // 매장 설정
  "AdminStoreSettingsTab.tsx#latitude": { kind: "other" },
  "AdminStoreSettingsTab.tsx#longitude": { kind: "other" },
};

interface NumberInputSource {
  key: string;
  /** Attribute source text, e.g. `HOURLY_WAGE_INPUT.min`, `1000`, `0.000001`. */
  attributes: Record<string, string>;
  importsFromPayInput: ReadonlySet<string>;
}

function readAttributes(
  element: ts.JsxSelfClosingElement | ts.JsxOpeningElement,
  file: string,
): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const property of element.attributes.properties) {
    if (!ts.isJsxAttribute(property)) {
      // `{...props}` could carry min/max/step that this check cannot see.
      throw new Error(`${file}: spread attributes on <input> are not analyzable`);
    }
    const name = property.name.getText();
    const initializer = property.initializer;
    if (!initializer) {
      attributes[name] = "true";
    } else if (ts.isStringLiteral(initializer)) {
      attributes[name] = initializer.text;
    } else if (ts.isJsxExpression(initializer) && initializer.expression) {
      attributes[name] = initializer.expression.getText();
    }
  }
  return attributes;
}

function collectNumberInputs(): NumberInputSource[] {
  const found: NumberInputSource[] = [];
  const files = readdirSync(ADMIN_COMPONENTS_DIR).filter((name) =>
    name.endsWith(".tsx"),
  );

  for (const file of files) {
    const source = ts.createSourceFile(
      file,
      readFileSync(resolve(ADMIN_COMPONENTS_DIR, file), "utf8"),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX,
    );

    const importsFromPayInput = new Set<string>();
    for (const statement of source.statements) {
      if (
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        statement.moduleSpecifier.text === PAY_INPUT_MODULE &&
        statement.importClause?.namedBindings &&
        ts.isNamedImports(statement.importClause.namedBindings)
      ) {
        for (const element of statement.importClause.namedBindings.elements) {
          // `import { A as B }` would let a different object hide behind the name.
          if (!element.propertyName) importsFromPayInput.add(element.name.text);
        }
      }
    }

    const visit = (node: ts.Node): void => {
      if (
        (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
        node.tagName.getText() === "input"
      ) {
        const attributes = readAttributes(node, file);
        if (attributes.type === "number") {
          found.push({
            key: `${file}#${attributes.value ?? "(uncontrolled)"}`,
            attributes,
            importsFromPayInput,
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }

  return found;
}

function resolveNumber(expression: string | undefined): number | undefined {
  if (expression === undefined) return undefined;
  if (/^-?\d[\d_]*(?:\.\d+)?$/.test(expression)) {
    return Number(expression.replaceAll("_", ""));
  }
  const [constantName, field] = expression.split(".");
  if (
    constantName !== undefined &&
    constantName in PAY_CONSTANTS &&
    (field === "min" || field === "max" || field === "step")
  ) {
    return PAY_CONSTANTS[constantName as PayConstantName][field];
  }
  throw new Error(`cannot resolve number input attribute: ${expression}`);
}

/**
 * The browser's check for the attributes as written.
 *
 * With `min`, valid values are `min + n * step` (the C-1 shape). Without `min`
 * the grid is anchored at the input's `value` attribute, which React keeps equal
 * to the current value of a controlled input, so no step mismatch can occur.
 * This relies on react-dom syncing the attribute on every update (`updateInput`
 * calls `setDefaultValue` with no focus guard in 19.3.1). Checked in Chrome on
 * 2026-12-09: typing 10030 into the `step={1000}` adjustment field left
 * `validity.stepMismatch === false` while still focused and Enter submitted
 * the form. If a React upgrade stops syncing the attribute, the grid anchors
 * at 0 and this rule must treat a missing `min` as `min = 0`.
 */
function isAcceptedAsWritten(
  amount: number,
  attributes: Record<string, string>,
): boolean {
  const min = resolveNumber(attributes.min);
  const max = resolveNumber(attributes.max);
  const step = resolveNumber(attributes.step) ?? 1;

  if (max !== undefined && amount > max) return false;
  if (min === undefined) return true;
  return isAcceptedByNumberInput(amount, { min, max, step });
}

describe("admin number inputs (C-1 regression)", () => {
  const inputs = collectNumberInputs();
  const byKey = new Map(inputs.map((input) => [input.key, input]));

  it("classifies every <input type=\"number\"> in components/admin", () => {
    // A new or renamed number input must be added to NUMBER_INPUTS on purpose.
    expect(inputs.map((input) => input.key).sort()).toEqual(
      Object.keys(NUMBER_INPUTS).sort(),
    );
  });

  const payInputs = Object.entries(NUMBER_INPUTS).flatMap(([key, rule]) =>
    rule.kind === "pay" ? [{ key, rule }] : [],
  );

  it.each(payInputs)(
    "$key takes min, max and step from the shared pay-input constant",
    ({ key, rule }) => {
      const input = byKey.get(key);

      expect(input?.importsFromPayInput.has(rule.constant)).toBe(true);
      expect(input?.attributes).toMatchObject({
        min: `${rule.constant}.min`,
        max: `${rule.constant}.max`,
        step: `${rule.constant}.step`,
      });
    },
  );

  it.each(payInputs)(
    "$key lets the browser submit ordinary pay amounts",
    ({ key, rule }) => {
      const attributes = byKey.get(key)?.attributes ?? {};

      for (const amount of rule.amounts) {
        expect(isAcceptedAsWritten(amount, attributes), String(amount)).toBe(
          true,
        );
      }
    },
  );

  const adjustmentInputs = Object.entries(NUMBER_INPUTS).flatMap(([key, rule]) =>
    rule.kind === "adjustment" ? [{ key, rule }] : [],
  );

  it("covers the month-end adjustment field", () => {
    expect(adjustmentInputs.map(({ key }) => key)).toEqual([
      "AdminPayrollTab.tsx#adjAmountInput",
    ]);
  });

  it.each(adjustmentInputs)(
    "$key lets the browser submit adjustments that are not multiples of the step",
    ({ key, rule }) => {
      const attributes = byKey.get(key)?.attributes ?? {};

      // Adding `min` would anchor the step grid and turn this into C-1 again;
      // the amounts (incl. negative deductions) then stop being accepted.
      for (const amount of rule.amounts) {
        expect(isAcceptedAsWritten(amount, attributes), String(amount)).toBe(
          true,
        );
      }
    },
  );

  it("detects the C-1 attribute combination", () => {
    // The combination that shipped before the fix, as it would be written in JSX.
    const broken = { type: "number", min: "1", step: "100" };

    expect(isAcceptedAsWritten(12_000, broken)).toBe(false);
    expect(isAcceptedAsWritten(10_030, broken)).toBe(false);
    expect(isAcceptedAsWritten(12_001, broken)).toBe(true);
  });
});
