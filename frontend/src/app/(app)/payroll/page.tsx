import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  PayrollClient,
  type PayrollEstimateState,
  type PayrollSnapshotView,
} from "@/components/payroll/PayrollClient";
import { ROLE_LABELS } from "@/lib/auth/guards";
import { requireActiveSession } from "@/lib/auth/session";
import {
  calculateEstimatedPayrollForEmployee,
  getMonthBounds,
  isEligiblePayrollTarget,
  listRecentYearMonths,
  type PayTermInput,
  type QualifyingAttendanceInput,
} from "@/lib/payroll/calc";
import {
  loadStoreOperationStates,
  type StoreOperationState,
} from "@/lib/operations/server-lookups";
import { isOperationHistoryComplete } from "@/lib/shifts/day-records";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getKstBusinessDate } from "@/lib/time/business-date";
import { getKstYearMonth } from "@/lib/time/format";
import type { PayType } from "@/types/auth";

export const metadata: Metadata = {
  title: "내 급여",
};

interface PayrollPageProps {
  searchParams: Promise<{ month?: string }>;
}

interface SnapshotRow {
  year_month: string;
  pay_type_snapshot: PayType;
  total_work_minutes: number;
  rounding_unit_snapshot: number | null;
  monthly_salary_snapshot: number;
  base_pay: number;
  allowances_json: {
    hourly_breakdown?: {
      business_date: string;
      worked_seconds: number;
      break_minutes: number;
      hourly_wage: number;
    }[];
  } | null;
  adjustment_amount: number;
  adjustment_note: string | null;
  total_pay: number;
  adjusted_count: number;
  confirmed_at: string;
}

interface PayTermRow {
  effective_from: string;
  pay_type: PayType;
  hourly_wage: number | null;
  monthly_salary: number | null;
  rounding_unit: number;
  default_break_minutes: number;
}

interface AttendanceRow {
  id: string;
  business_date: string;
  clock_in_at: string | null;
  clock_out_at: string | null;
  break_minutes: number | null;
  status: "NORMAL" | "ADJUSTED";
  operation_id: string | null;
  no_open_resolution: string | null;
}

function estimatePayroll({
  selectedMonth,
  employmentStartedOn,
  employmentEndedOn,
  payTerms,
  attendances,
  operationStates,
}: {
  selectedMonth: string;
  employmentStartedOn: string | null;
  employmentEndedOn: string | null;
  payTerms: PayTermRow[];
  attendances: AttendanceRow[];
  operationStates: StoreOperationState[];
}): PayrollEstimateState {
  const closedOpIds = new Set(
    operationStates.filter((op) => op.status === "CLOSED").map((op) => op.id),
  );
  const qualifyingAttendances: QualifyingAttendanceInput[] = attendances
    .filter(
      (a) =>
        Boolean(a.clock_in_at && a.clock_out_at) &&
        ((a.operation_id !== null && closedOpIds.has(a.operation_id)) ||
          (a.operation_id === null && a.no_open_resolution === "WORKED")),
    )
    .map((a) => ({
      id: a.id,
      businessDate: a.business_date,
      clockInAt: a.clock_in_at!,
      clockOutAt: a.clock_out_at!,
      breakMinutes: a.break_minutes,
      status: a.status,
    }));

  const { monthStart, monthEnd } = getMonthBounds(selectedMonth);
  const isPayTarget = isEligiblePayrollTarget({
    employmentStartedOn,
    employmentEndedOn,
    hasQualifyingAttendance: qualifyingAttendances.length > 0,
    monthStart,
    monthEnd,
  });
  if (!isPayTarget) return { status: "NOT_PAY_TARGET" };

  const terms: PayTermInput[] = payTerms.map((t) => ({
    effectiveFrom: t.effective_from,
    payType: t.pay_type,
    hourlyWage: t.hourly_wage,
    monthlySalary: t.monthly_salary,
    roundingUnit: t.rounding_unit,
    defaultBreakMinutes: t.default_break_minutes,
  }));

  const calc = calculateEstimatedPayrollForEmployee({
    yearMonth: selectedMonth,
    employmentStartedOn,
    terms,
    attendances: qualifyingAttendances,
  });

  return {
    status: "ESTIMATED",
    estimate: {
      payType: calc.payType,
      roundingUnit: calc.roundingUnit,
      monthlySalary: calc.monthlySalary,
      totalWorkMinutes: calc.totalWorkMinutes,
      workedDays: calc.workedDays,
      adjustedCount: calc.adjustedCount,
      basePay: calc.basePay,
      totalPay: calc.totalPay,
      breakdown: calc.breakdown,
      missingPayTerm: calc.missingPayTerm,
    },
  };
}

export default async function PayrollPage({ searchParams }: PayrollPageProps) {
  const session = await requireActiveSession();
  const { profile } = session;

  if (profile.role === "OWNER") {
    redirect("/admin?tab=pay");
  }

  const params = await searchParams;
  const currentYearMonth = getKstYearMonth(getKstBusinessDate());
  const selectedMonth =
    params.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month)
      ? params.month
      : currentYearMonth;

  const availableMonths = Array.from(
    new Set([selectedMonth, ...listRecentYearMonths(currentYearMonth, 12)]),
  ).sort((a, b) => b.localeCompare(a));

  const { monthStart, monthEnd } = getMonthBounds(selectedMonth);
  const supabase = await createSupabaseServerClient();

  const [snapshotRes, payProfileRes, payTermsRes, attRes, operationStatesRes] =
    await Promise.all([
      supabase
        .from("payroll_snapshots")
        .select(
          "year_month, pay_type_snapshot, total_work_minutes, rounding_unit_snapshot, monthly_salary_snapshot, base_pay, allowances_json, adjustment_amount, adjustment_note, total_pay, adjusted_count, confirmed_at",
        )
        .eq("store_id", profile.storeId)
        .eq("profile_id", profile.id)
        .eq("year_month", selectedMonth)
        .maybeSingle<SnapshotRow>(),
      supabase
        .from("employee_pay_profiles")
        .select("employment_started_on, employment_ended_on")
        .eq("store_id", profile.storeId)
        .eq("profile_id", profile.id)
        .maybeSingle<{
          employment_started_on: string;
          employment_ended_on: string | null;
        }>(),
      supabase
        .from("employee_pay_terms")
        .select(
          "effective_from, pay_type, hourly_wage, monthly_salary, rounding_unit, default_break_minutes",
        )
        .eq("store_id", profile.storeId)
        .eq("profile_id", profile.id)
        .order("effective_from", { ascending: false }),
      supabase
        .from("attendance_logs")
        .select(
          "id, business_date, clock_in_at, clock_out_at, break_minutes, status, operation_id, no_open_resolution",
        )
        .eq("store_id", profile.storeId)
        .eq("profile_id", profile.id)
        .gte("business_date", monthStart)
        .lte("business_date", monthEnd)
        .order("business_date", { ascending: true }),
      // CREW cannot read CLOSED daily_operations through RLS; without this
      // server-only state lookup every closed day looked unqualified (0원).
      loadStoreOperationStates({
        sessionClient: supabase,
        actorAuthUserId: session.authUserId,
        storeId: profile.storeId,
        from: monthStart,
        to: monthEnd,
      }),
    ]);

  const snapRow = snapshotRes.data;
  const snapshot: PayrollSnapshotView | null = snapRow
    ? {
        yearMonth: snapRow.year_month,
        payType: snapRow.pay_type_snapshot,
        totalWorkMinutes: snapRow.total_work_minutes,
        roundingUnit: snapRow.rounding_unit_snapshot,
        monthlySalary: snapRow.monthly_salary_snapshot,
        basePay: snapRow.base_pay,
        adjustmentAmount: snapRow.adjustment_amount,
        adjustmentNote: snapRow.adjustment_note,
        totalPay: snapRow.total_pay,
        adjustedCount: snapRow.adjusted_count,
        confirmedAt: snapRow.confirmed_at,
        hourlyBreakdown: Array.isArray(snapRow.allowances_json?.hourly_breakdown)
          ? snapRow.allowances_json.hourly_breakdown
          : [],
      }
    : null;

  // 서버 전용 조회가 실패해 RLS 세션 조회로 대체되면 크루는 마감한 영업일을 거의 받지 못한다.
  // 그 목록으로 계산하면 마감된 근무가 빠진 금액(0원 또는 일부 합계)이 나온다. (Issue #64)
  const estimateState: PayrollEstimateState =
    !operationStatesRes.ok ||
    !isOperationHistoryComplete(operationStatesRes, profile.role === "MANAGER") ||
    snapshotRes.error ||
    payProfileRes.error ||
    payTermsRes.error ||
    attRes.error
      ? { status: "UNAVAILABLE" }
      : estimatePayroll({
          selectedMonth,
          employmentStartedOn:
            payProfileRes.data?.employment_started_on ?? null,
          employmentEndedOn: payProfileRes.data?.employment_ended_on ?? null,
          payTerms: (payTermsRes.data ?? []) as PayTermRow[],
          attendances: (attRes.data ?? []) as AttendanceRow[],
          operationStates: operationStatesRes.states,
        });

  return (
    <PayrollClient
      staffName={profile.name}
      roleLabel={ROLE_LABELS[profile.role]}
      selectedMonth={selectedMonth}
      availableMonths={availableMonths}
      snapshot={snapshot}
      estimateState={estimateState}
    />
  );
}
