import type { PayType, UserRole } from "@/types/auth";

export interface CreateStaffFormInput {
  name: string;
  role: UserRole;
  payType: PayType;
  hourlyWage?: number | null;
  monthlySalary?: number | null;
  employmentStartedOn: string;
  roundingUnit?: number;
  defaultBreakMinutes?: number;
  phone?: string | null;
  bankAccount?: string | null;
  inviteExpiresHours?: number;
}

export interface ValidatedCreateStaffPayload {
  p_name: string;
  p_role: "MANAGER" | "CREW";
  p_pay_type: PayType;
  p_hourly_wage: number | null;
  p_monthly_salary: number | null;
  p_employment_started_on: string;
  p_rounding_unit: 1 | 10;
  p_default_break_minutes: number;
  p_phone: string | null;
  p_bank_account: string | null;
  p_invite_expires_hours: number;
}

export type StaffValidationResult =
  | { ok: true; data: ValidatedCreateStaffPayload }
  | { ok: false; message: string };

const DATE_ISO_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** Same limit as the `profiles.name` CHECK and the `update_staff_name` RPC. */
export const STAFF_NAME_MAX_LENGTH = 20;

const STAFF_NAME_MESSAGE = "직원 이름은 1~20자로 입력해 주세요.";

export function parseStaffName(
  raw: unknown,
): { ok: true; name: string } | { ok: false; message: string } {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (name.length < 1 || name.length > STAFF_NAME_MAX_LENGTH) {
    return { ok: false, message: STAFF_NAME_MESSAGE };
  }
  return { ok: true, name };
}

export function isValidIsoCalendarDate(value: string): boolean {
  if (!DATE_ISO_PATTERN.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  const utcDate = new Date(Date.UTC(year, month - 1, day));
  return (
    utcDate.getUTCFullYear() === year &&
    utcDate.getUTCMonth() === month - 1 &&
    utcDate.getUTCDate() === day
  );
}

export function validateCreateStaffInput(
  input: CreateStaffFormInput,
): StaffValidationResult {
  const name = parseStaffName(input.name);
  if (!name.ok) {
    return name;
  }

  if (input.role !== "CREW" && input.role !== "MANAGER") {
    return {
      ok: false,
      message: "직원 등록은 크루(CREW) 또는 매니저(MANAGER) 직급만 가능합니다.",
    };
  }

  if (input.payType !== "HOURLY" && input.payType !== "MONTHLY") {
    return { ok: false, message: "급여 형태를 선택해 주세요." };
  }

  const startedOn = input.employmentStartedOn.trim();
  if (!isValidIsoCalendarDate(startedOn)) {
    return {
      ok: false,
      message: "입사일은 유효한 YYYY-MM-DD 날짜로 입력해 주세요.",
    };
  }

  const roundingUnit = input.roundingUnit === 1 ? 1 : 10;

  let hourlyWage: number | null = null;
  let monthlySalary: number | null = null;
  let defaultBreakMinutes = 0;

  if (input.payType === "HOURLY") {
    const wage = Number(input.hourlyWage);
    if (!Number.isInteger(wage) || wage <= 0 || wage > 1_000_000) {
      return {
        ok: false,
        message: "시급은 1원 이상 1,000,000원 이하의 정수로 입력해 주세요.",
      };
    }
    hourlyWage = wage;

    const rawBreak =
      input.defaultBreakMinutes === undefined
        ? 0
        : Number(input.defaultBreakMinutes);
    if (!Number.isInteger(rawBreak) || rawBreak < 0 || rawBreak > 480) {
      return {
        ok: false,
        message: "기본 휴게시간은 0분 이상 480분 이하의 정수로 입력해 주세요.",
      };
    }
    defaultBreakMinutes = rawBreak;
  } else {
    const salary = Number(input.monthlySalary);
    if (!Number.isInteger(salary) || salary <= 0 || salary > 50_000_000) {
      return {
        ok: false,
        message: "월급은 1원 이상 50,000,000원 이하의 정수로 입력해 주세요.",
      };
    }
    monthlySalary = salary;
    // Monthly staff always have default_break_minutes = 0 per DB constraint
    defaultBreakMinutes = 0;
  }

  const phone = input.phone?.trim() || null;
  if (phone && phone.length > 30) {
    return { ok: false, message: "연락처는 30자 이하로 입력해 주세요." };
  }

  const bankAccount = input.bankAccount?.trim() || null;
  if (bankAccount && bankAccount.length > 60) {
    return { ok: false, message: "급여 계좌는 60자 이하로 입력해 주세요." };
  }

  const rawExpires =
    input.inviteExpiresHours === undefined
      ? 72
      : Number(input.inviteExpiresHours);
  const inviteExpiresHours =
    Number.isInteger(rawExpires) && rawExpires >= 1 && rawExpires <= 720
      ? rawExpires
      : 72;

  return {
    ok: true,
    data: {
      p_name: name.name,
      p_role: input.role,
      p_pay_type: input.payType,
      p_hourly_wage: hourlyWage,
      p_monthly_salary: monthlySalary,
      p_employment_started_on: startedOn,
      p_rounding_unit: roundingUnit,
      p_default_break_minutes: defaultBreakMinutes,
      p_phone: phone,
      p_bank_account: bankAccount,
      p_invite_expires_hours: inviteExpiresHours,
    },
  };
}

export function mapStaffRpcError(errorMessage: string): string {
  const msg = errorMessage.toUpperCase();

  if (msg.includes("FORBIDDEN_ROLE")) {
    return "사장님(OWNER) 권한으로만 실행할 수 있습니다.";
  }
  if (msg.includes("INACTIVE_PROFILE")) {
    return "비활성화된 계정으로는 요청할 수 없습니다.";
  }
  if (msg.includes("OWNER_PAY_PROFILE_NOT_ALLOWED")) {
    return "사장(OWNER) 계정은 급여 정산 대상이 아니므로 직원 등록으로 생성할 수 없습니다.";
  }
  if (msg.includes("PAYROLL_LOCKED")) {
    // 직원 등록(입사일)·급여 조건 변경(적용일)·퇴사 처리(퇴사일) 어디서 나도 맞는 문구로 둔다.
    return "이미 급여가 확정된 달에 걸리는 날짜입니다. 급여가 확정되지 않은 달의 날짜로 입력해 주세요.";
  }
  if (msg.includes("PROFILE_ALREADY_LINKED")) {
    return "이미 카카오 계정이 연결된 직원은 초대 코드를 재발급할 수 없습니다.";
  }
  if (msg.includes("STAFF_NOT_FOUND_OR_INACTIVE")) {
    return "재직 중인 직원 프로필을 찾지 못했습니다.";
  }
  if (msg.includes("CONFLICTING_CLEAR_AND_VALUE")) {
    return "같은 항목을 지우면서 동시에 새 값으로 바꿀 수는 없습니다.";
  }
  if (msg.includes("CANNOT_CLEAR_END_DATE_OF_INACTIVE_STAFF")) {
    return "이미 퇴사 처리된 직원의 퇴사일은 지울 수 없습니다.";
  }
  if (msg.includes("PAY_TERM_CONFLICT_WITH_LATER_TERM")) {
    return "이후에 적용되는 월중 시급 조건과 맞지 않습니다. 급여 형태·절사 단위는 그 조건과 같아야 합니다.";
  }
  if (msg.includes("PAY_TERM_CONFLICT_IN_MONTH")) {
    return "같은 달에 이미 다른 급여 조건이 있어 이 날짜로는 저장할 수 없습니다.";
  }
  if (msg.includes("MID_MONTH_TERM_REQUIRES_EXISTING_HOURLY_TERM")) {
    return "입사일보다 앞선 월 중간 날짜에는 급여 조건을 넣을 수 없습니다. 입사 조건을 고치려면 적용일을 입사일로 골라 주세요.";
  }
  if (msg.includes("MID_MONTH_CHANGE_ONLY_HOURLY_WAGE_ALLOWED")) {
    return "월 중간에는 시급만 바꿀 수 있습니다. 급여 형태·절사 단위는 매월 1일부터 바꿔 주세요.";
  }
  if (msg.includes("INVALID_DEFAULT_BREAK_MINUTES")) {
    return "기본 휴게시간은 0분 이상으로 입력해 주세요.";
  }
  if (msg.includes("EMPLOYMENT_START_REQUIRED")) {
    return "입사일을 입력해 주세요.";
  }
  if (msg.includes("INVALID_STAFF_NAME")) {
    return STAFF_NAME_MESSAGE;
  }

  return "직원 처리 중 오류가 발생했습니다. 입력 값을 확인한 뒤 다시 시도해 주세요.";
}
