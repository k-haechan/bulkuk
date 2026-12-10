/**
 * 직원 수정 모달(`M1-B07`)의 연락처·계좌 입력 상태 (GitHub Issue #33 · M-7).
 *
 * 저장된 연락처·계좌는 화면으로 내려보내지 않는다(PII). 그래서 입력 칸은 항상 빈 칸으로
 * 열리고, 빈 칸은 "건드리지 않음"이다. 지우려면 지우기 표시를 따로 켜야 한다.
 *
 * 서버는 지우기와 새 값을 함께 받으면 `CONFLICTING_CLEAR_AND_VALUE` 로 거부한다.
 * 이 모듈은 그 조합이 화면에서 만들어지지 않게 하고, 만들어지더라도 서버로 나가지 않게 한다.
 */

export interface ContactFieldDraft {
  /** 입력 칸에 적은 새 값. */
  text: string;
  /** 저장된 값을 지우겠다는 표시. */
  clear: boolean;
}

export const EMPTY_CONTACT_FIELD: ContactFieldDraft = { text: "", clear: false };

/** 지우기를 켜면 적어 둔 새 값은 버린다. 끄더라도 되살리지 않는다. */
export function setContactFieldClear(
  draft: ContactFieldDraft,
  clear: boolean,
): ContactFieldDraft {
  return clear ? { text: "", clear: true } : { text: draft.text, clear: false };
}

/** 지우기가 켜진 동안에는 입력 칸이 잠긴다. 잠금을 비켜 들어온 입력도 받지 않는다. */
export function setContactFieldText(
  draft: ContactFieldDraft,
  text: string,
): ContactFieldDraft {
  return draft.clear ? draft : { text, clear: false };
}

export interface ContactFieldSubmit {
  /** 새 값. `null` 이면 서버가 저장된 값을 그대로 둔다. */
  value: string | null;
  clear: boolean;
}

/** 서버 액션에 넘길 값. 지우기가 켜져 있으면 새 값은 항상 `null` 이다. */
export function resolveContactFieldSubmit(
  draft: ContactFieldDraft,
): ContactFieldSubmit {
  if (draft.clear) {
    return { value: null, clear: true };
  }
  const value = draft.text.trim();
  return { value: value === "" ? null : value, clear: false };
}

export interface ClearedContactFields {
  phone: boolean;
  bankAccount: boolean;
}

function clearedLabels(cleared: ClearedContactFields): string {
  return [cleared.phone ? "연락처" : null, cleared.bankAccount ? "계좌번호" : null]
    .filter((label): label is string => label !== null)
    .join("·");
}

/**
 * 저장 전에 한 번 더 묻는 문구. 지우는 항목이 없으면 `null`.
 * 저장된 값을 화면에서 볼 수 없으므로, 지운 뒤에는 화면에서 되찾을 방법이 없다.
 */
export function buildContactClearConfirmMessage(
  staffName: string,
  cleared: ClearedContactFields,
): string | null {
  const labels = clearedLabels(cleared);
  if (labels === "") return null;
  return `${staffName}님의 저장된 ${labels}를 지웁니다. 지운 값은 되돌릴 수 없어요. 계속할까요?`;
}

export interface StaffUpdateChanges {
  name: boolean;
  /** 급여 조건·입사일·연락처·계좌 가운데 하나라도 저장 요청에 실렸는지. */
  payOrEmployment: boolean;
}

/**
 * 저장 완료 안내. 저장된 값이 원래 있었는지는 화면이 알지 못하므로
 * "지웠다"가 아니라 지금 상태("비워 두었다")로 말한다.
 */
export function buildStaffUpdateSuccessMessage(
  staffName: string,
  cleared: ClearedContactFields,
  changes: StaffUpdateChanges,
): string {
  if (changes.name && !changes.payOrEmployment) {
    return `${staffName}님의 이름을 바꿨어요.`;
  }
  const subject = changes.name ? "이름과 급여·재직 정보" : "급여·재직 정보";
  const base = `${staffName}님의 ${subject}를 업데이트했어요.`;
  const labels = clearedLabels(cleared);
  return labels === "" ? base : `${base} ${labels}는 비워 두었어요.`;
}
