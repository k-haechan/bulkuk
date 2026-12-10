import { describe, expect, it } from "vitest";
import {
  EMPTY_CONTACT_FIELD,
  buildContactClearConfirmMessage,
  buildStaffUpdateSuccessMessage,
  resolveContactFieldSubmit,
  setContactFieldClear,
  setContactFieldText,
  type ContactFieldDraft,
} from "./staff-contact-draft";

/**
 * GitHub Issue #33 · M-7 (화면 쪽).
 *
 * 연락처·계좌는 저장된 값을 화면에 내려보내지 않는 쓰기 전용 입력이다. 빈 칸은
 * "건드리지 않음"이고, 지우려면 지우기 표시를 켜야 한다. 서버(RPC)는 지우기와 새 값을
 * 함께 받으면 CONFLICTING_CLEAR_AND_VALUE 로 거부하므로, 화면 상태가 어떻게 되든
 * 그 조합이 서버로 나가지 않는다는 것을 여기서 고정한다.
 */

const ALL_DRAFTS: ContactFieldDraft[] = [
  { text: "", clear: false },
  { text: "   ", clear: false },
  { text: "010-1234-5678", clear: false },
  { text: "", clear: true },
  // 화면에서는 만들 수 없는 조합이지만, 만들어지더라도 서버로 나가면 안 된다.
  { text: "010-1234-5678", clear: true },
  { text: "  국민 123-45  ", clear: true },
];

describe("contact field draft (M-7)", () => {
  it("starts blank with clearing off", () => {
    expect(EMPTY_CONTACT_FIELD).toEqual({ text: "", clear: false });
    expect(resolveContactFieldSubmit(EMPTY_CONTACT_FIELD)).toEqual({
      value: null,
      clear: false,
    });
  });

  it("turning clearing on drops whatever was typed", () => {
    const typed = setContactFieldText(EMPTY_CONTACT_FIELD, "010-1234-5678");

    expect(setContactFieldClear(typed, true)).toEqual({ text: "", clear: true });
  });

  it("turning clearing off does not bring the dropped text back", () => {
    const typed = setContactFieldText(EMPTY_CONTACT_FIELD, "010-1234-5678");
    const cleared = setContactFieldClear(typed, true);

    expect(setContactFieldClear(cleared, false)).toEqual({
      text: "",
      clear: false,
    });
  });

  it("ignores typing while clearing is on", () => {
    const cleared = setContactFieldClear(EMPTY_CONTACT_FIELD, true);

    expect(setContactFieldText(cleared, "010-9999-0000")).toEqual({
      text: "",
      clear: true,
    });
  });

  it("accepts typing again once clearing is turned off", () => {
    const cleared = setContactFieldClear(EMPTY_CONTACT_FIELD, true);
    const reopened = setContactFieldClear(cleared, false);

    expect(setContactFieldText(reopened, "010-9999-0000")).toEqual({
      text: "010-9999-0000",
      clear: false,
    });
  });

  it("treats a blank or whitespace-only field as untouched", () => {
    expect(resolveContactFieldSubmit({ text: "", clear: false })).toEqual({
      value: null,
      clear: false,
    });
    expect(resolveContactFieldSubmit({ text: "   ", clear: false })).toEqual({
      value: null,
      clear: false,
    });
  });

  it("sends a trimmed new value when clearing is off", () => {
    expect(
      resolveContactFieldSubmit({ text: "  010-1234-5678 ", clear: false }),
    ).toEqual({ value: "010-1234-5678", clear: false });
  });

  it("lets clearing win over leftover text", () => {
    expect(
      resolveContactFieldSubmit({ text: "010-1234-5678", clear: true }),
    ).toEqual({ value: null, clear: true });
  });

  it.each(ALL_DRAFTS)(
    "never submits a value together with the clear flag: %o",
    (draft) => {
      const submit = resolveContactFieldSubmit(draft);

      expect(submit.clear && submit.value !== null).toBe(false);
      expect(submit.value === "").toBe(false);
    },
  );
});

describe("contact clear confirm message (M-7)", () => {
  it("asks nothing when no field is being cleared", () => {
    expect(
      buildContactClearConfirmMessage("김크루", {
        phone: false,
        bankAccount: false,
      }),
    ).toBeNull();
  });

  it.each([
    [{ phone: true, bankAccount: false }, "연락처를", "계좌번호"],
    [{ phone: false, bankAccount: true }, "계좌번호를", "연락처"],
  ])("names only the field being cleared: %o", (cleared, phrase, absent) => {
    const message = buildContactClearConfirmMessage("김크루", cleared);

    expect(message).toContain("김크루님");
    expect(message).toContain(phrase);
    expect(message).not.toContain(absent);
    expect(message).toContain("되돌릴 수 없");
  });

  it("names both fields when both are being cleared", () => {
    expect(
      buildContactClearConfirmMessage("김크루", {
        phone: true,
        bankAccount: true,
      }),
    ).toContain("연락처·계좌번호를");
  });
});

describe("staff update success message (M-7)", () => {
  it("keeps the existing wording when nothing is cleared", () => {
    expect(
      buildStaffUpdateSuccessMessage(
        "김크루",
        { phone: false, bankAccount: false },
        { name: false, payOrEmployment: true },
      ),
    ).toBe("김크루님의 급여·재직 정보를 업데이트했어요.");
  });

  it.each([
    [{ phone: true, bankAccount: false }, "연락처는 비워 두었어요."],
    [{ phone: false, bankAccount: true }, "계좌번호는 비워 두었어요."],
    [{ phone: true, bankAccount: true }, "연락처·계좌번호는 비워 두었어요."],
  ])("says which fields are now empty: %o", (cleared, phrase) => {
    const message = buildStaffUpdateSuccessMessage("김크루", cleared, {
      name: false,
      payOrEmployment: true,
    });

    expect(message).toContain("김크루님의 급여·재직 정보를 업데이트했어요.");
    expect(message).toContain(phrase);
    // 저장된 값이 있었는지 화면은 모른다. "지웠어요"처럼 있었다고 단정하는 말은 쓰지 않는다.
    expect(message).not.toContain("지웠");
  });

  it("says only the name changed when nothing else was touched", () => {
    const message = buildStaffUpdateSuccessMessage(
      "김크루정",
      { phone: false, bankAccount: false },
      { name: true, payOrEmployment: false },
    );

    expect(message).toBe("김크루정님의 이름을 바꿨어요.");
  });

  it("names both when the name and other details changed together", () => {
    expect(
      buildStaffUpdateSuccessMessage(
        "김크루정",
        { phone: true, bankAccount: false },
        { name: true, payOrEmployment: true },
      ),
    ).toBe(
      "김크루정님의 이름과 급여·재직 정보를 업데이트했어요. 연락처는 비워 두었어요.",
    );
  });
});
