import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * GitHub Issue #33 · M-7 (화면 쪽) 배선 확인.
 *
 * 이 저장소에는 컴포넌트 렌더 테스트 환경이 없다. `staff-contact-draft.test.ts` 가
 * "지우기와 새 값은 함께 나가지 않는다"를 순수 함수로 고정하지만, 모달이 그 결과를
 * 쓰지 않고 입력 상태를 직접 서버 액션에 넘기면 소용이 없다. 그래서
 * `pay-input.forms.test.ts` 와 같은 방식으로 모달 소스를 읽어, 서버 액션에 넘기는
 * 인자가 어디서 오는지 확인한다.
 */

const MODAL_FILE = resolve(
  import.meta.dirname,
  "../../components/admin/AdminStaffEditModal.tsx",
);

function readUpdateActionArguments(): Record<string, string> {
  const source = ts.createSourceFile(
    "AdminStaffEditModal.tsx",
    readFileSync(MODAL_FILE, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

  const found: Record<string, string>[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText() === "updateStaffPayProfileAction"
    ) {
      const [argument] = node.arguments;
      if (!argument || !ts.isObjectLiteralExpression(argument)) {
        throw new Error("updateStaffPayProfileAction must take an object literal");
      }
      const properties: Record<string, string> = {};
      for (const property of argument.properties) {
        if (!ts.isPropertyAssignment(property)) {
          // `...rest` 나 축약 속성은 값의 출처를 이 검사가 볼 수 없다.
          throw new Error(
            `unanalyzable argument property: ${property.getText()}`,
          );
        }
        properties[property.name.getText()] = property.initializer.getText();
      }
      found.push(properties);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);

  if (found.length !== 1) {
    throw new Error(
      `expected exactly one updateStaffPayProfileAction call, found ${found.length}`,
    );
  }
  return found[0]!;
}

describe("AdminStaffEditModal → updateStaffPayProfileAction (M-7 wiring)", () => {
  const args = readUpdateActionArguments();

  it("takes each field's value and clear flag from the same resolved submit", () => {
    expect(args).toMatchObject({
      phone: "phoneSubmit.value",
      clearPhone: "phoneSubmit.clear",
      bankAccount: "bankAccountSubmit.value",
      clearBankAccount: "bankAccountSubmit.clear",
    });
  });

  it("has no control that sets or clears the end date of a staff member in service", () => {
    // 퇴사일은 퇴사 처리(deactivateStaffAction)로만 기록한다. 재직 중인 직원에게 퇴사일이
    // 있는 상태가 화면에서 생기지 않으므로, 지우는 조작부도 두지 않는다.
    expect(Object.keys(args)).not.toContain("employmentEndedOn");
    expect(Object.keys(args)).not.toContain("clearEmploymentEndedOn");
  });
});
