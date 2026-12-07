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

  let totalSeconds = 0;
  let hourlyNumerator = 0;
  let adjustedCount = 0;
  let missingPayTerm = false;
  const unconfirmedBreakDates: string[] = [];
  const breakdown: HourlyBreakdownItem[] = [];

  for (const att of sortedAttendances) {
    const startMs = new Date(att.clockInAt).getTime();
    const endMs = new Date(att.clockOutAt).getTime();
    const workedSeconds =
      Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
        ? (endMs - startMs) / 1000
        : 0;

    totalSeconds += workedSeconds;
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
      const payableSeconds = Math.max(0, workedSeconds - effectiveBreak * 60);
      hourlyNumerator += payableSeconds * dayTerm.hourlyWage;
      breakdown.push({
        businessDate: att.businessDate,
        clockInAt: att.clockInAt,
        clockOutAt: att.clockOutAt,
        workedSeconds: Math.trunc(workedSeconds),
        breakMinutes: effectiveBreak,
        hourlyWage: dayTerm.hourlyWage,
        status: att.status,
      });
    } else {
      breakdown.push({
        businessDate: att.businessDate,
        clockInAt: att.clockInAt,
        clockOutAt: att.clockOutAt,
        workedSeconds: Math.trunc(workedSeconds),
        breakMinutes: 0,
        hourlyWage: 0,
        status: att.status,
      });
    }
  }

  const totalWorkMinutes = Math.floor(totalSeconds / 60);
  const roundingUnit =
    monthTerm.payType === "HOURLY" ? monthTerm.roundingUnit || 10 : null;

  let basePay = 0;
  if (monthTerm.payType === "HOURLY") {
    const unit = roundingUnit ?? 10;
    basePay = Math.floor(hourlyNumerator / (3600 * unit)) * unit;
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
