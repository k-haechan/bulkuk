import type { Metadata } from "next";
import {
  AdminPanelClient,
  type AdminTabKey,
} from "@/components/admin/AdminPanelClient";
import type {
  AdminPayrollState,
  AdminPayrollTargetRow,
} from "@/components/admin/AdminPayrollTab";
import type { AdminShiftDefaultsState } from "@/components/admin/AdminShiftDefaultsSection";
import type { AdminStoreSettingsState } from "@/components/admin/AdminStoreSettingsTab";
import {
  assembleAdminStaffList,
  type AdminInviteCodeRow,
  type AdminPayProfileRow,
  type AdminPayTermRow,
  type AdminProfileRow,
  type AdminStaffLoadResult,
} from "@/lib/admin/staff-list";
import { requireRole } from "@/lib/auth/session";
import {
  calculateEstimatedPayrollForEmployee,
  getMonthBounds,
  isEligiblePayrollTarget,
  isPayrollMonthConfirmable,
  listRecentYearMonths,
  type PayTermInput,
  type QualifyingAttendanceInput,
} from "@/lib/payroll/calc";
import {
  SHIFT_TIME_DEFAULT_COLUMNS,
  toShiftTimeDefaults,
  type ShiftTimeDefaultsRow,
} from "@/lib/shifts/time-range";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getKstBusinessDate } from "@/lib/time/business-date";
import { getKstYearMonth } from "@/lib/time/format";
import type { PayType } from "@/types/auth";

export const metadata: Metadata = {
  title: "매장 관리",
};

interface AdminPageProps {
  searchParams: Promise<{ tab?: string; month?: string }>;
}

function parseAdminTab(raw: string | undefined): AdminTabKey {
  if (raw === "pay" || raw === "settings" || raw === "staff") {
    return raw;
  }
  return "staff";
}

interface SnapshotRow {
  profile_id: string;
  pay_type_snapshot: PayType;
  total_work_minutes: number;
  base_pay: number;
  adjustment_amount: number;
  adjustment_note: string | null;
  total_pay: number;
  adjusted_count: number;
}

interface AttendanceRow {
  id: string;
  profile_id: string;
  business_date: string;
  clock_in_at: string | null;
  clock_out_at: string | null;
  break_minutes: number | null;
  status: "NORMAL" | "ADJUSTED";
  operation_id: string | null;
  no_open_resolution: string | null;
}

async function loadAdminData(
  storeId: string,
  businessDate: string,
  selectedMonth: string,
): Promise<{
  staffResult: AdminStaffLoadResult;
  payrollData: AdminPayrollState;
  storeSettings: AdminStoreSettingsState;
  shiftDefaults: AdminShiftDefaultsState;
}> {
  const supabase = await createSupabaseServerClient();
  const { monthStart, monthEnd } = getMonthBounds(selectedMonth);
  const currentYearMonth = getKstYearMonth(businessDate);
  const availableMonths = Array.from(
    new Set([selectedMonth, ...listRecentYearMonths(currentYearMonth, 12)]),
  ).sort((a, b) => b.localeCompare(a));

  const [
    storeRes,
    profilesRes,
    payProfilesRes,
    payTermsRes,
    invitesRes,
    payrollRunRes,
    snapshotsRes,
    monthAttRes,
    closedOpsRes,
    shiftDefaultsRes,
  ] = await Promise.all([
    supabase
      .from("stores")
      .select("latitude, longitude, allowed_radius_m")
      .eq("id", storeId)
      .maybeSingle<{
        latitude: number;
        longitude: number;
        allowed_radius_m: number;
      }>(),
    supabase
      .from("profiles")
      .select("id, name, role, is_active, auth_user_id, created_at")
      .eq("store_id", storeId)
      .order("created_at", { ascending: true }),
    supabase
      .from("employee_pay_profiles")
      // PII(phone, bank_account)는 클라이언트 RSC payload로 직렬화되지 않도록 조회하지 않는다.
      .select("profile_id, employment_started_on, employment_ended_on")
      .eq("store_id", storeId),
    supabase
      .from("employee_pay_terms")
      .select(
        "profile_id, effective_from, pay_type, hourly_wage, monthly_salary, rounding_unit, default_break_minutes",
      )
      .eq("store_id", storeId)
      .order("effective_from", { ascending: false }),
    supabase
      .from("invite_codes")
      .select("profile_id, code, expires_at, used_at, created_at")
      .eq("store_id", storeId)
      .order("created_at", { ascending: false }),
    supabase
      .from("payroll_runs")
      .select("year_month, confirmed_at")
      .eq("store_id", storeId)
      .eq("year_month", selectedMonth)
      .maybeSingle<{ year_month: string; confirmed_at: string }>(),
    supabase
      .from("payroll_snapshots")
      .select(
        "profile_id, pay_type_snapshot, total_work_minutes, base_pay, adjustment_amount, adjustment_note, total_pay, adjusted_count",
      )
      .eq("store_id", storeId)
      .eq("year_month", selectedMonth),
    supabase
      .from("attendance_logs")
      .select(
        "id, profile_id, business_date, clock_in_at, clock_out_at, break_minutes, status, operation_id, no_open_resolution",
      )
      .eq("store_id", storeId)
      .gte("business_date", monthStart)
      .lte("business_date", monthEnd),
    supabase
      .from("daily_operations")
      .select("id")
      .eq("store_id", storeId)
      .eq("status", "CLOSED")
      .gte("business_date", monthStart)
      .lte("business_date", monthEnd),
    // 기본 근무 시간은 GPS 설정과 따로 읽는다. 이 열을 못 읽어도 GPS 설정은 그대로 쓴다. (Issue #80)
    supabase
      .from("stores")
      .select(SHIFT_TIME_DEFAULT_COLUMNS)
      .eq("id", storeId)
      .maybeSingle<ShiftTimeDefaultsRow>(),
  ]);

  const profiles = (profilesRes.data as AdminProfileRow[] | null) ?? [];
  const payProfiles = (payProfilesRes.data as AdminPayProfileRow[] | null) ?? [];
  const payTerms = (payTermsRes.data as AdminPayTermRow[] | null) ?? [];

  const staffResult = assembleAdminStaffList(
    {
      profilesRes: { data: profilesRes.data as AdminProfileRow[] | null, error: profilesRes.error },
      payProfilesRes: {
        data: payProfilesRes.data as AdminPayProfileRow[] | null,
        error: payProfilesRes.error,
      },
      payTermsRes: { data: payTermsRes.data as AdminPayTermRow[] | null, error: payTermsRes.error },
      invitesRes: { data: invitesRes.data as AdminInviteCodeRow[] | null, error: invitesRes.error },
    },
    Date.now(),
    businessDate,
  );

  const payProfileMap = new Map<string, AdminPayProfileRow>();
  for (const pp of payProfiles) {
    payProfileMap.set(pp.profile_id, pp);
  }

  const termsByProfile = new Map<string, PayTermInput[]>();
  for (const t of payTerms) {
    const list = termsByProfile.get(t.profile_id) ?? [];
    list.push({
      effectiveFrom: t.effective_from,
      payType: t.pay_type,
      hourlyWage: t.hourly_wage,
      monthlySalary: t.monthly_salary,
      roundingUnit: t.rounding_unit,
      defaultBreakMinutes: t.default_break_minutes,
    });
    termsByProfile.set(t.profile_id, list);
  }

  const closedOpIds = new Set(
    ((closedOpsRes.data ?? []) as { id: string }[]).map((r) => r.id),
  );
  const attByProfile = new Map<string, QualifyingAttendanceInput[]>();
  for (const a of (monthAttRes.data ?? []) as AttendanceRow[]) {
    const isQualifying =
      Boolean(a.clock_in_at && a.clock_out_at) &&
      ((a.operation_id !== null && closedOpIds.has(a.operation_id)) ||
        (a.operation_id === null && a.no_open_resolution === "WORKED"));
    if (!isQualifying) continue;
    const list = attByProfile.get(a.profile_id) ?? [];
    list.push({
      id: a.id,
      businessDate: a.business_date,
      clockInAt: a.clock_in_at!,
      clockOutAt: a.clock_out_at!,
      breakMinutes: a.break_minutes,
      status: a.status,
    });
    attByProfile.set(a.profile_id, list);
  }

  // 하나라도 읽지 못하면 그 값을 빈 목록으로 읽지 않는다. 마감한 영업일을 못 읽으면 시급제가 0원,
  // 확정 기록을 못 읽으면 확정한 달이 미확정으로 보이고, 지급 대상이 비면 조정 초안이 빠진 채
  // 확정할 수 있게 된다. (Issue #64)
  const payrollReadFailed = Boolean(
    profilesRes.error ||
      payProfilesRes.error ||
      payTermsRes.error ||
      payrollRunRes.error ||
      snapshotsRes.error ||
      monthAttRes.error ||
      closedOpsRes.error,
  );

  const payrollRun = payrollRunRes.data;
  const snapshots = (snapshotsRes.data ?? []) as SnapshotRow[];
  const snapshotByProfile = new Map<string, SnapshotRow>();
  for (const s of snapshots) {
    snapshotByProfile.set(s.profile_id, s);
  }

  const payrollRows: AdminPayrollTargetRow[] = [];
  for (const p of profiles) {
    if (p.role === "OWNER") continue;
    const pp = payProfileMap.get(p.id);
    const snap = snapshotByProfile.get(p.id);
    const qAtts = attByProfile.get(p.id) ?? [];

    if (payrollRun) {
      if (!snap) continue;
      payrollRows.push({
        profileId: p.id,
        name: p.name,
        role: p.role,
        isActive: p.is_active,
        employmentStartedOn: pp?.employment_started_on ?? null,
        employmentEndedOn: pp?.employment_ended_on ?? null,
        payType: snap.pay_type_snapshot,
        totalWorkMinutes: snap.total_work_minutes,
        workedDays: qAtts.length,
        adjustedCount: snap.adjusted_count,
        basePay: snap.base_pay,
        confirmedAdjustmentAmount: snap.adjustment_amount,
        confirmedAdjustmentNote: snap.adjustment_note,
        confirmedTotalPay: snap.total_pay,
        missingPayTerm: false,
      });
      continue;
    }

    const eligible = isEligiblePayrollTarget({
      employmentStartedOn: pp?.employment_started_on ?? null,
      employmentEndedOn: pp?.employment_ended_on ?? null,
      hasQualifyingAttendance: qAtts.length > 0,
      monthStart,
      monthEnd,
    });
    if (!eligible) continue;

    const est = calculateEstimatedPayrollForEmployee({
      yearMonth: selectedMonth,
      employmentStartedOn: pp?.employment_started_on ?? null,
      terms: termsByProfile.get(p.id) ?? [],
      attendances: qAtts,
    });

    payrollRows.push({
      profileId: p.id,
      name: p.name,
      role: p.role,
      isActive: p.is_active,
      employmentStartedOn: pp?.employment_started_on ?? null,
      employmentEndedOn: pp?.employment_ended_on ?? null,
      payType: est.payType,
      totalWorkMinutes: est.totalWorkMinutes,
      workedDays: est.workedDays,
      adjustedCount: est.adjustedCount,
      basePay: est.basePay,
      confirmedAdjustmentAmount: 0,
      confirmedAdjustmentNote: null,
      confirmedTotalPay: null,
      missingPayTerm: est.missingPayTerm,
    });
  }

  payrollRows.sort((a, b) => a.name.localeCompare(b.name, "ko"));

  return {
    staffResult,
    payrollData: payrollReadFailed
      ? { status: "UNAVAILABLE", selectedMonth, availableMonths }
      : {
          status: "LOADED",
          selectedMonth,
          availableMonths,
          isConfirmable: isPayrollMonthConfirmable(selectedMonth),
          isConfirmed: Boolean(payrollRun),
          confirmedAt: payrollRun?.confirmed_at ?? null,
          rows: payrollRows,
        },
    // 매장을 읽지 못하면 좌표를 지어 채우지 않는다. 그 값을 저장하면 매장 위치가 바뀌어
    // 모든 GPS 출퇴근 체크가 실패한다. (#63 결정 14)
    storeSettings:
      storeRes.error || !storeRes.data
        ? { status: "UNAVAILABLE" }
        : {
            status: "LOADED",
            settings: {
              latitude: storeRes.data.latitude,
              longitude: storeRes.data.longitude,
              allowedRadiusM: storeRes.data.allowed_radius_m,
            },
          },
    // 읽지 못한 값을 코드 기본값으로 채워 보여 주면 저장할 때 실제 값을 덮어쓴다.
    shiftDefaults:
      shiftDefaultsRes.error || !shiftDefaultsRes.data
        ? { status: "UNAVAILABLE" }
        : {
            status: "LOADED",
            defaults: toShiftTimeDefaults(shiftDefaultsRes.data),
          },
  };
}

export default async function AdminPage({ searchParams }: AdminPageProps) {
  const session = await requireRole(["OWNER"], "/?notice=forbidden");
  const params = await searchParams;
  const initialTab = parseAdminTab(params.tab);
  const businessDate = getKstBusinessDate();
  const currentYearMonth = getKstYearMonth(businessDate);
  const selectedMonth =
    params.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month)
      ? params.month
      : currentYearMonth;

  const { staffResult, payrollData, storeSettings, shiftDefaults } =
    await loadAdminData(session.profile.storeId, businessDate, selectedMonth);

  return (
    <AdminPanelClient
      actorProfileId={session.profile.id}
      storeName={session.storeName}
      staff={staffResult.ok ? staffResult.staff : []}
      loadError={staffResult.ok ? null : staffResult.message}
      defaultStartedOn={businessDate}
      initialTab={initialTab}
      payrollData={payrollData}
      storeSettings={storeSettings}
      shiftDefaults={shiftDefaults}
    />
  );
}
