import type { Metadata } from "next";
import Link from "next/link";
import {
  CloseWizardClient,
  type CloseWorkerRow,
} from "@/components/operations/CloseWizardClient";
import type { OperationManualItem } from "@/components/operations/OperationsClient";
import type { UserRole } from "@/types/auth";
import { requireRole } from "@/lib/auth/session";
import { resolveEffectiveBreakDefault } from "@/lib/operations/break-minutes";
import {
  loadConfirmedPayrollMonths,
  loadStaffBreakDefaults,
} from "@/lib/operations/server-lookups";
import {
  SHIFT_TIME_DEFAULT_COLUMNS,
  toShiftTimeDefaults,
  type ShiftTimeDefaultsRow,
} from "@/lib/shifts/time-range";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getKstYearMonth } from "@/lib/time/format";

export const metadata: Metadata = {
  title: "관리자 일일 마감",
};

interface OpenOperationRow {
  id: string;
  business_date: string;
  opened_by: string;
  opened_at: string;
}

interface ProfileRow {
  id: string;
  name: string;
  role: UserRole;
}

interface AttendanceRow {
  id: string;
  profile_id: string;
  clock_in_at: string | null;
  clock_out_at: string | null;
  status: "NORMAL" | "ADJUSTED";
  break_minutes: number | null;
  no_open_resolution: string | null;
}

interface ShiftRow {
  id: string;
  profile_id: string;
  scheduled_start_at: string;
  scheduled_end_at: string;
  is_absent: boolean;
  absent_note: string | null;
}

interface ManualRow {
  id: string;
  title: string;
  description: string | null;
  is_required: boolean;
  display_order: number;
}

export default async function OperationsClosePage() {
  const session = await requireRole(["OWNER", "MANAGER"]);
  const { profile } = session;
  const supabase = await createSupabaseServerClient();

  const { data: openOp } = await supabase
    .from("daily_operations")
    .select("id, business_date, opened_by, opened_at")
    .eq("store_id", profile.storeId)
    .eq("status", "OPENED")
    .order("business_date", { ascending: true })
    .limit(1)
    .maybeSingle<OpenOperationRow>();

  if (!openOp) {
    return (
      <div className="mx-auto max-w-[640px] py-10">
        <section className="rounded-[15px] border border-border-line bg-bg-surface p-6 text-center">
          <h1 className="text-xl font-extrabold text-ink-primary">
            진행 중인 영업일이 없습니다
          </h1>
          <p className="mt-2 text-sm text-ink-muted">
            매장이 오픈된 상태에서만 일일 마감을 진행할 수 있습니다.
          </p>
          <div className="mt-5">
            <Link
              href="/operations"
              className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] bg-accent-amber px-5 text-sm font-bold text-accent-amber-ink"
            >
              오픈·마감 화면으로 이동
            </Link>
          </div>
        </section>
      </div>
    );
  }

  const targetMonth = getKstYearMonth(openOp.business_date);

  const [
    storeRes,
    profilesRes,
    attRes,
    shiftsRes,
    breakDefaults,
    manualsRes,
    suppliesRes,
    confirmedMonthsRes,
    shiftDefaultsRes,
  ] = await Promise.all([
    supabase
      .from("stores")
      .select("allowed_radius_m")
      .eq("id", profile.storeId)
      .maybeSingle<{ allowed_radius_m: number }>(),
    supabase
      .from("profiles")
      .select("id, name, role")
      .eq("store_id", profile.storeId),
    supabase
      .from("attendance_logs")
      .select(
        "id, profile_id, clock_in_at, clock_out_at, status, break_minutes, no_open_resolution",
      )
      .eq("store_id", profile.storeId)
      .eq("business_date", openOp.business_date),
    supabase
      .from("shifts")
      .select(
        "id, profile_id, scheduled_start_at, scheduled_end_at, is_absent, absent_note",
      )
      .eq("store_id", profile.storeId)
      .eq("business_date", openOp.business_date),
    // MANAGER cannot read other employees' pay terms through RLS, so the pay
    // form and default break come from a server-only lookup (no amounts).
    loadStaffBreakDefaults({
      sessionClient: supabase,
      actorAuthUserId: session.authUserId,
      storeId: profile.storeId,
    }),
    supabase
      .from("operation_manuals")
      .select("id, title, description, is_required, display_order")
      .eq("store_id", profile.storeId)
      .eq("phase", "CLOSE")
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase
      .from("supply_requests")
      .select("id, urgency")
      .eq("store_id", profile.storeId)
      .eq("status", "NEEDED"),
    // payroll_runs 의 RLS 는 사장 전용이라 매니저 세션으로는 읽을 수 없다. 서버 전용 조회로
    // 확정한 달을 읽는다. 읽지 못하면 잠금 표시 없이 진행하고 저장은 RPC 가
    // PAYROLL_LOCKED 로 거부한다. (#64 · ADR-0027)
    loadConfirmedPayrollMonths({
      sessionClient: supabase,
      actorAuthUserId: session.authUserId,
      storeId: profile.storeId,
      role: profile.role,
    }),
    // 기본 근무 시간은 GPS 설정과 따로 읽는다. 읽지 못해도 마감은 그대로 진행되고
    // 근태 보정 창만 코드 기본값으로 시작한다. (#47 · #80)
    supabase
      .from("stores")
      .select(SHIFT_TIME_DEFAULT_COLUMNS)
      .eq("id", profile.storeId)
      .maybeSingle<ShiftTimeDefaultsRow>(),
  ]);

  const profileMap = new Map<string, ProfileRow>();
  for (const row of (profilesRes.data ?? []) as ProfileRow[]) {
    profileMap.set(row.id, row);
  }

  const validAttendances = ((attRes.data ?? []) as AttendanceRow[]).filter(
    (a) =>
      a.no_open_resolution !== "VOID" &&
      profileMap.get(a.profile_id)?.role !== "OWNER",
  );
  const nonOwnerShifts = ((shiftsRes.data ?? []) as ShiftRow[]).filter(
    (s) => profileMap.get(s.profile_id)?.role !== "OWNER",
  );

  const attByProfile = new Map<string, AttendanceRow>();
  for (const att of validAttendances) {
    attByProfile.set(att.profile_id, att);
  }

  const shiftByProfile = new Map<string, ShiftRow>();
  for (const shift of nonOwnerShifts) {
    if (!shiftByProfile.has(shift.profile_id)) {
      shiftByProfile.set(shift.profile_id, shift);
    }
  }

  const workerIds = new Set<string>([
    ...attByProfile.keys(),
    ...shiftByProfile.keys(),
  ]);

  const workerRows: CloseWorkerRow[] = Array.from(workerIds).map((pid) => {
    const staff = profileMap.get(pid);
    const att = attByProfile.get(pid) ?? null;
    const shift = shiftByProfile.get(pid) ?? null;
    const term = resolveEffectiveBreakDefault(
      breakDefaults,
      pid,
      openOp.business_date,
    );

    return {
      key: `${pid}-${att?.id ?? shift?.id ?? "row"}`,
      profileId: pid,
      staffName: staff?.name ?? "직원",
      role: staff?.role ?? "CREW",
      payType: term?.payType ?? "HOURLY",
      defaultBreakMinutes: term?.defaultBreakMinutes ?? 0,
      attendanceId: att?.id ?? null,
      clockInAt: att?.clock_in_at ?? null,
      clockOutAt: att?.clock_out_at ?? null,
      attendanceStatus: att?.status ?? null,
      breakMinutes: att?.break_minutes ?? null,
      shiftId: shift?.id ?? null,
      scheduledStartAt: shift?.scheduled_start_at ?? null,
      scheduledEndAt: shift?.scheduled_end_at ?? null,
      isAbsent: shift?.is_absent ?? false,
      absentNote: shift?.absent_note ?? null,
    };
  });

  const closeManuals: OperationManualItem[] = (
    (manualsRes.data ?? []) as ManualRow[]
  ).map((m) => ({
    id: m.id,
    title: m.title,
    content: m.description ?? "",
    isRequired: m.is_required,
    displayOrder: m.display_order,
  }));

  const pendingSupplies = (suppliesRes.data ?? []) as {
    id: string;
    urgency: "NORMAL" | "URGENT";
  }[];
  const urgentSuppliesCount = pendingSupplies.filter(
    (s) => s.urgency === "URGENT",
  ).length;

  return (
    // Keyed by operation: when another business day becomes the open one while
    // this screen is mounted, no client state of the previous day is carried over.
    <CloseWizardClient
      key={openOp.id}
      actorProfileId={profile.id}
      actorRole={profile.role}
      storeName={session.storeName}
      allowedRadiusM={storeRes.data?.allowed_radius_m ?? 40}
      operationId={openOp.id}
      businessDate={openOp.business_date}
      openedAt={openOp.opened_at}
      openedByName={profileMap.get(openOp.opened_by)?.name ?? "담당자"}
      isPayrollLocked={
        confirmedMonthsRes.ok && confirmedMonthsRes.months.includes(targetMonth)
      }
      shiftTimeDefaults={toShiftTimeDefaults(shiftDefaultsRes.data)}
      workerRows={workerRows}
      closeManuals={closeManuals}
      pendingSuppliesCount={pendingSupplies.length}
      urgentSuppliesCount={urgentSuppliesCount}
    />
  );
}
