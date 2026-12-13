import type { PayType } from "@/types/auth";

export interface PayTermInput {
  effectiveFrom: string;
  payType: PayType;
  hourlyWage: number | null;
  monthlySalary: number | null;
  roundingUnit: number;
  defaultBreakMinutes: number;
}

export interface QualifyingAttendanceInput {
  id: string;
  businessDate: string;
  clockInAt: string;
  clockOutAt: string;
  breakMinutes: number | null;
  status: "NORMAL" | "ADJUSTED";
}

export interface HourlyBreakdownItem {
  businessDate: string;
  clockInAt: string;
  clockOutAt: string;
  workedSeconds: number;
  breakMinutes: number;
  hourlyWage: number;
  status: "NORMAL" | "ADJUSTED";
}

export interface EstimatedPayrollSummary {
  payType: PayType;
  roundingUnit: number | null;
  monthlySalary: number;
  totalWorkMinutes: number;
  workedDays: number;
  adjustedCount: number;
  basePay: number;
  adjustmentAmount: number;
  totalPay: number;
  breakdown: HourlyBreakdownItem[];
  missingPayTerm: boolean;
  unconfirmedBreakDates: string[];
}

export function getMonthBounds(yearMonth: string): {
  monthStart: string;
  monthEnd: string;
  nextMonthStart: string;
} {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(yearMonth);
  if (!match) {
    throw new Error(`Invalid yearMonth: ${yearMonth}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const monthStart = `${yearMonth}-01`;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const monthEnd = `${yearMonth}-${String(lastDay).padStart(2, "0")}`;

  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextMonthStart = `${String(nextYear).padStart(4, "0")}-${String(nextMonth).padStart(2, "0")}-01`;

  return { monthStart, monthEnd, nextMonthStart };
}

/**
 * Returns the exact UTC Date corresponding to next month 1st 06:00:00 KST.
 */
export function getPayrollConfirmableAt(yearMonth: string): Date {
  const { nextMonthStart } = getMonthBounds(yearMonth);
  const [y = 2026, m = 1, d = 1] = nextMonthStart.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 6 - 9, 0, 0, 0));
}

export function isPayrollMonthConfirmable(
  yearMonth: string,
  now: Date = new Date(),
): boolean {
  return now.getTime() >= getPayrollConfirmableAt(yearMonth).getTime();
}

export function listRecentYearMonths(
  currentYearMonth: string,
  count: number = 12,
): string[] {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(currentYearMonth);
  if (!match) return [currentYearMonth];
  let year = Number(match[1]);
  let month = Number(match[2]);
  const result: string[] = [];
  for (let i = 0; i < count; i += 1) {
    result.push(`${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`);
    month -= 1;
    if (month === 0) {
      month = 12;
      year -= 1;
    }
  }
  return result;
}

export function isEligiblePayrollTarget(params: {
  employmentStartedOn: string | null;
  employmentEndedOn: string | null;
  hasQualifyingAttendance: boolean;
  monthStart: string;
  monthEnd: string;
}): boolean {
  if (params.hasQualifyingAttendance) return true;
  if (!params.employmentStartedOn) return false;
  if (params.employmentStartedOn > params.monthEnd) return false;
  if (params.employmentEndedOn && params.employmentEndedOn < params.monthStart) {
    return false;
  }
  return true;
}

/**
 * 월급제는 일할 계산 없이 정산월의 월급 전액을 기본급으로 잡는다 (ADR-0008 · ADR-0010).
 * 퇴사일(마지막 근무 영업일)이 정산월 말일보다 앞선 월급제 직원은 사장이 조정 금액으로
 * 일할 금액을 직접 넣어야 하므로, 퇴사 처리와 급여 확정 화면이 이 조건으로 안내를 띄운다.
 * 말일까지 근무한 경우는 한 달을 채웠으므로 해당하지 않는다.
 */
export function isMidMonthResignationOnMonthlyPay(params: {
  payType: PayType | null;
  employmentEndedOn: string | null;
  yearMonth: string;
}): boolean {
  if (params.payType !== "MONTHLY" || !params.employmentEndedOn) return false;
  const { monthStart, monthEnd } = getMonthBounds(params.yearMonth);
  return (
    params.employmentEndedOn >= monthStart &&
    params.employmentEndedOn < monthEnd
  );
}

/**
 * 입사일이 정산월 1일보다 뒤인 월급제 직원. 퇴사월과 같은 이유로 월급 전액이 잡히므로
 * 급여 확정 화면이 이 조건으로 안내를 띄운다. 1일에 입사했으면 한 달을 채웠으므로 해당하지 않는다.
 */
export function isMidMonthHireOnMonthlyPay(params: {
  payType: PayType | null;
  employmentStartedOn: string | null;
  yearMonth: string;
}): boolean {
  if (params.payType !== "MONTHLY" || !params.employmentStartedOn) return false;
  const { monthStart, monthEnd } = getMonthBounds(params.yearMonth);
  return (
    params.employmentStartedOn > monthStart &&
    params.employmentStartedOn <= monthEnd
  );
}

const MICROS_PER_SECOND = BigInt(1_000_000);

function toBigInt(value: number): bigint {
  return Number.isFinite(value) ? BigInt(Math.trunc(value)) : BigInt(0);
}

/**
 * `timestamptz` 문자열을 epoch 기준 정수 마이크로초로 읽는다.
 *
 * 확정 급여(`confirm_payroll`)는 PostgreSQL의 마이크로초 `numeric`으로 계산한다.
 * `new Date()`는 밀리초 아래를 버리므로(`.123999` → `.123`) 그대로 쓰면 근태 1건마다
 * 최대 1ms씩 어긋나고, 월 합계가 절사 경계에 걸리면 예상 급여가 확정 급여와 1원·10원 달라진다.
 * 그래서 소수 초는 문자열에서 직접 읽는다. PostgreSQL JSON 출력은 끝자리 0을 생략한다(`.12`).
 */
export function parseTimestampMicros(value: string): bigint | null {
  const match =
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(
      value.trim(),
    );
  if (!match) {
    const fallbackMs = new Date(value).getTime();
    return Number.isFinite(fallbackMs)
      ? BigInt(fallbackMs) * BigInt(1000)
      : null;
  }

  const [, datePart = "", timePart = "", fraction = "", zone = ""] = match;
  const wholeSecondMs = Date.parse(
    `${datePart}T${timePart}${normalizeUtcOffset(zone)}`,
  );
  if (!Number.isFinite(wholeSecondMs)) return null;

  const fractionMicros = BigInt(fraction.padEnd(6, "0").slice(0, 6) || "0");
  return BigInt(wholeSecondMs) * BigInt(1000) + fractionMicros;
}

/** `+09`, `+0900`을 `Date.parse`가 받는 `+09:00` 형태로 맞춘다. */
function normalizeUtcOffset(zone: string): string {
  if (zone === "" || zone.toUpperCase() === "Z") return zone.toUpperCase();
  const sign = zone[0];
  const digits = zone.slice(1).replace(":", "");
  return `${sign}${digits.slice(0, 2)}:${digits.slice(2, 4) || "00"}`;
}

function sortTermsDesc(terms: PayTermInput[]): PayTermInput[] {
  return [...terms].sort((a, b) =>
    b.effectiveFrom.localeCompare(a.effectiveFrom),
  );
}

export function resolveMonthPayTerm(
  terms: PayTermInput[],
  monthStart: string,
  monthEnd: string,
  employmentStartedOn: string | null,
): PayTermInput | null {
  const sorted = sortTermsDesc(terms);
  const anchor =
    employmentStartedOn && employmentStartedOn > monthStart
      ? employmentStartedOn
      : monthStart;

  const atAnchor = sorted.find((t) => t.effectiveFrom <= anchor);
  if (atAnchor) return atAnchor;

  return sorted.find((t) => t.effectiveFrom <= monthEnd) ?? null;
}

export function resolveDatePayTerm(
  terms: PayTermInput[],
  businessDate: string,
): PayTermInput | null {
  const sorted = sortTermsDesc(terms);
  return sorted.find((t) => t.effectiveFrom <= businessDate) ?? null;
}

export function calculateEstimatedPayrollForEmployee(params: {
  yearMonth: string;
  employmentStartedOn: string | null;
  terms: PayTermInput[];
  attendances: QualifyingAttendanceInput[];
  adjustmentAmount?: number;
}): EstimatedPayrollSummary {
  const { monthStart, monthEnd } = getMonthBounds(params.yearMonth);
  const monthTerm = resolveMonthPayTerm(
    params.terms,
    monthStart,
    monthEnd,
    params.employmentStartedOn,
  );

  const sortedAttendances = [...params.attendances].sort((a, b) =>
    a.businessDate.localeCompare(b.businessDate),
  );

  if (!monthTerm) {
    return {
      payType: "HOURLY",
      roundingUnit: 10,
      monthlySalary: 0,
      totalWorkMinutes: 0,
      workedDays: sortedAttendances.length,
      adjustedCount: sortedAttendances.filter((a) => a.status === "ADJUSTED")
        .length,
      basePay: 0,
      adjustmentAmount: params.adjustmentAmount ?? 0,
      totalPay: Math.max(0, params.adjustmentAmount ?? 0),
      breakdown: [],
      missingPayTerm: true,
      unconfirmedBreakDates: [],
    };
  }

  let totalMicros = BigInt(0);
  let hourlyNumerator = BigInt(0);
  let adjustedCount = 0;
  let missingPayTerm = false;
  const unconfirmedBreakDates: string[] = [];
  const breakdown: HourlyBreakdownItem[] = [];

  for (const att of sortedAttendances) {
    const startMicros = parseTimestampMicros(att.clockInAt);
    const endMicros = parseTimestampMicros(att.clockOutAt);
    const workedMicros =
      startMicros !== null && endMicros !== null && endMicros > startMicros
        ? endMicros - startMicros
        : BigInt(0);
    const workedSeconds = Number(workedMicros / MICROS_PER_SECOND);

    totalMicros += workedMicros;
    if (att.status === "ADJUSTED") {
      adjustedCount += 1;
    }

    if (monthTerm.payType === "HOURLY") {
      const dayTerm = resolveDatePayTerm(params.terms, att.businessDate);
      if (!dayTerm || dayTerm.hourlyWage === null) {
        missingPayTerm = true;
        continue;
      }
      if (att.breakMinutes === null) {
        unconfirmedBreakDates.push(att.businessDate);
      }
      const effectiveBreak = att.breakMinutes ?? dayTerm.defaultBreakMinutes ?? 0;
      const breakMicros =
        toBigInt(effectiveBreak) * BigInt(60) * MICROS_PER_SECOND;
      const payableMicros =
        workedMicros > breakMicros ? workedMicros - breakMicros : BigInt(0);
      hourlyNumerator += payableMicros * toBigInt(dayTerm.hourlyWage);
      breakdown.push({
        businessDate: att.businessDate,
        clockInAt: att.clockInAt,
        clockOutAt: att.clockOutAt,
        workedSeconds,
        breakMinutes: effectiveBreak,
        hourlyWage: dayTerm.hourlyWage,
        status: att.status,
      });
    } else {
      breakdown.push({
        businessDate: att.businessDate,
        clockInAt: att.clockInAt,
        clockOutAt: att.clockOutAt,
        workedSeconds,
        breakMinutes: 0,
        hourlyWage: 0,
        status: att.status,
      });
    }
  }

  const totalWorkMinutes = Number(
    totalMicros / (BigInt(60) * MICROS_PER_SECOND),
  );
  const roundingUnit =
    monthTerm.payType === "HOURLY" ? monthTerm.roundingUnit || 10 : null;

  let basePay = 0;
  if (monthTerm.payType === "HOURLY") {
    const unit = roundingUnit ?? 10;
    // div(SUM(유급 초 × 시급), 3600 × 절사 단위) × 절사 단위 — BigInt 나눗셈은 div()처럼 0 방향 절사다.
    basePay =
      Number(
        hourlyNumerator /
          (BigInt(3600) * MICROS_PER_SECOND * toBigInt(unit)),
      ) * unit;
  } else {
    basePay = monthTerm.monthlySalary ?? 0;
  }

  const adjustmentAmount = Math.trunc(params.adjustmentAmount ?? 0);
  const totalPay = Math.max(0, basePay + adjustmentAmount);

  return {
    payType: monthTerm.payType,
    roundingUnit,
    monthlySalary:
      monthTerm.payType === "MONTHLY" ? (monthTerm.monthlySalary ?? 0) : 0,
    totalWorkMinutes,
    workedDays: sortedAttendances.length,
    adjustedCount,
    basePay,
    adjustmentAmount,
    totalPay,
    breakdown,
    missingPayTerm,
    unconfirmedBreakDates,
  };
}
