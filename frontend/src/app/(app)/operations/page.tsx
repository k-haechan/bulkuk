import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { ActiveAttendanceSummary } from "@/components/attendance/AttendanceSheet";
import type { HandoverMemoData } from "@/components/operations/HandoverPaperCard";
import {
  OperationsClient,
  type ChecklistSnapshotItem,
  type OperationManualItem,
  type TodayOperationData,
  type TodayShiftEntry,
  type UnlinkedAttendanceItem,
  type VoidedAttendanceItem,
} from "@/components/operations/OperationsClient";
import { canAccessRouteForRole } from "@/lib/auth/guards";
import type { UserRole } from "@/types/auth";
import { hasTodayOpenShift, requireActiveSession } from "@/lib/auth/session";
import { resolveEffectiveBreakDefault } from "@/lib/operations/break-minutes";
import {
  loadConfirmedPayrollMonths,
  loadStaffBreakDefaults,
  loadStoreOperationStates,
} from "@/lib/operations/server-lookups";
import {
  loadVoidedAttendancePage,
  parseVoidedPage,
} from "@/lib/operations/voided-attendance";
import { hasGrantedOpenPermission } from "@/lib/shifts/open-permission";
import {
  SHIFT_TIME_DEFAULT_COLUMNS,
  toShiftTimeDefaults,
  type ShiftTimeDefaultsRow,
} from "@/lib/shifts/time-range";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getKstBusinessDate } from "@/lib/time/business-date";
import { getKstYearMonth } from "@/lib/time/format";

export const metadata: Metadata = {
  title: "오픈·마감",
};

interface ProfileRow {
  id: string;
  name: string;
  role: UserRole;
}

interface DailyOperationRow {
  id: string;
  business_date: string;
  status: "OPENED" | "CLOSED";
  opened_by: string;
  opened_at: string;
  open_checklist_snapshot: ChecklistSnapshotItem[] | null;
  closed_by: string | null;
  closed_at: string | null;
  close_checklist_snapshot: ChecklistSnapshotItem[] | null;
  closing_handover_memo: string | null;
  no_handover_issue: boolean;
}

interface ManualRow {
  id: string;
  title: string;
  description: string | null;
  is_required: boolean;
  display_order: number;
}

interface ShiftRow {
  id: string;
  profile_id: string;
  scheduled_start_at: string;
  scheduled_end_at: string;
  is_open_shift: boolean;
  is_absent: boolean;
}

interface AttendanceRow {
  id: string;
  profile_id: string;
  business_date: string;
  clock_in_at: string | null;
  clock_out_at: string | null;
  status: "NORMAL" | "ADJUSTED";
}

interface OperationsPageProps {
  /** `voidPage`: 미근무로 확인한 출근 기록 목록의 페이지(1부터). */
  searchParams?: Promise<{ voidPage?: string | string[] }>;
}

export default async function OperationsPage({
  searchParams,
}: OperationsPageProps = {}) {
  const session = await requireActiveSession();
  const { profile } = session;
  const params = (await searchParams) ?? {};

  const isCrewOpenShiftToday =
    profile.role === "CREW"
      ? await hasTodayOpenShift(profile.storeId, profile.id)
      : false;

  if (
    !canAccessRouteForRole("/operations", profile.role, {
      isCrewOpenShiftToday,
    })
  ) {
    redirect("/?notice=forbidden");
  }

  const supabase = await createSupabaseServerClient();
  const todayBusinessDate = getKstBusinessDate();
  const isAdmin = profile.role === "OWNER" || profile.role === "MANAGER";

  const [
    storeRes,
    profilesRes,
    operationStatesRes,
    todayOpRes,
    prevClosedRes,
    openManualsRes,
    todayShiftsRes,
    todayAttRes,
    myOpenAttRes,
    unlinkedAttRes,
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
    // An open-duty CREW cannot read a previous day's OPENED row through RLS,
    // so the unclosed-day warning uses the server-only state lookup.
    loadStoreOperationStates({
      sessionClient: supabase,
      actorAuthUserId: session.authUserId,
      storeId: profile.storeId,
      from: todayBusinessDate,
      to: todayBusinessDate,
    }),
    supabase
      .from("daily_operations")
      .select(
        "id, business_date, status, opened_by, opened_at, open_checklist_snapshot, closed_by, closed_at, close_checklist_snapshot, closing_handover_memo, no_handover_issue",
      )
      .eq("store_id", profile.storeId)
      .eq("business_date", todayBusinessDate)
      .maybeSingle<DailyOperationRow>(),
    supabase
      .from("daily_operations")
      .select(
        "business_date, closing_handover_memo, no_handover_issue, closed_by",
      )
      .eq("store_id", profile.storeId)
      .eq("status", "CLOSED")
      .lt("business_date", todayBusinessDate)
      .order("business_date", { ascending: false })
      .limit(1)
      .maybeSingle<{
        business_date: string;
        closing_handover_memo: string | null;
        no_handover_issue: boolean;
        closed_by: string | null;
      }>(),
    supabase
      .from("operation_manuals")
      .select("id, title, description, is_required, display_order")
      .eq("store_id", profile.storeId)
      .eq("phase", "OPEN")
      .order("display_order", { ascending: true })
      .order("created_at", { ascending: true }),
    supabase
      .from("shifts")
      .select(
        "id, profile_id, scheduled_start_at, scheduled_end_at, is_open_shift, is_absent",
      )
      .eq("store_id", profile.storeId)
      .eq("business_date", todayBusinessDate)
      .order("is_open_shift", { ascending: false })
      .order("scheduled_start_at", { ascending: true }),
    supabase
      .from("attendance_logs")
      .select("id, profile_id, business_date, clock_in_at, clock_out_at, status")
      .eq("store_id", profile.storeId)
      .eq("business_date", todayBusinessDate)
      .or("no_open_resolution.is.null,no_open_resolution.neq.VOID"),
    supabase
      .from("attendance_logs")
      .select("id, profile_id, business_date, clock_in_at, clock_out_at, status")
      .eq("store_id", profile.storeId)
      .eq("profile_id", profile.id)
      .is("clock_out_at", null)
      .not("clock_in_at", "is", null)
      .or("no_open_resolution.is.null,no_open_resolution.neq.VOID")
      .order("business_date", { ascending: false })
      .limit(1)
      .maybeSingle<AttendanceRow>(),
    isAdmin
      ? supabase
          .from("attendance_logs")
          .select(
            "id, profile_id, business_date, clock_in_at, clock_out_at, status",
          )
          .eq("store_id", profile.storeId)
          .is("operation_id", null)
          .is("no_open_resolution", null)
          .lt("business_date", todayBusinessDate)
          .order("business_date", { ascending: false })
          .limit(30)
      : Promise.resolve({ data: [] as AttendanceRow[], error: null }),
    // payroll_runs 의 RLS 는 사장 전용이라 매니저 세션으로는 읽을 수 없다. 서버 전용 조회로
    // 확정한 달만 읽고, 화면에는 행마다 잠금 여부만 넘긴다. (#64 · ADR-0027)
    loadConfirmedPayrollMonths({
      sessionClient: supabase,
      actorAuthUserId: session.authUserId,
      storeId: profile.storeId,
      role: profile.role,
    }),
    // 기본 근무 시간은 GPS 설정과 따로 읽는다. 읽지 못해도 화면은 그대로 뜨고
    // 근태 보정 창만 코드 기본값으로 시작한다. (#47 · #80)
    isAdmin
      ? supabase
          .from("stores")
          .select(SHIFT_TIME_DEFAULT_COLUMNS)
          .eq("id", profile.storeId)
          .maybeSingle<ShiftTimeDefaultsRow>()
      : Promise.resolve({ data: null }),
  ]);

  const profileMap = new Map<string, ProfileRow>();
  for (const row of (profilesRes.data ?? []) as ProfileRow[]) {
    profileMap.set(row.id, row);
  }

  const todayAttRows = (todayAttRes.data ?? []) as AttendanceRow[];
  const todayAttByProfile = new Map<string, AttendanceRow>();
  for (const row of todayAttRows) {
    todayAttByProfile.set(row.profile_id, row);
  }

  const myTodayAtt = todayAttByProfile.get(profile.id) ?? null;
  const myActiveAttRow = myOpenAttRes.data ?? myTodayAtt;
  const myAttendance: ActiveAttendanceSummary | null = myActiveAttRow
    ? {
        id: myActiveAttRow.id,
        businessDate: myActiveAttRow.business_date,
        clockInAt: myActiveAttRow.clock_in_at,
        clockOutAt: myActiveAttRow.clock_out_at,
        status: myActiveAttRow.status,
      }
    : null;

  const hasClockedInToday = Boolean(myTodayAtt?.clock_in_at);

  const todayOpRow = todayOpRes.data;
  const todayOp: TodayOperationData | null = todayOpRow
    ? {
        id: todayOpRow.id,
        businessDate: todayOpRow.business_date,
        status: todayOpRow.status,
        openedAt: todayOpRow.opened_at,
        openedByName: profileMap.get(todayOpRow.opened_by)?.name ?? "담당자",
        openChecklistSnapshot: Array.isArray(todayOpRow.open_checklist_snapshot)
          ? todayOpRow.open_checklist_snapshot
          : [],
        closedAt: todayOpRow.closed_at,
        closedByName: todayOpRow.closed_by
          ? (profileMap.get(todayOpRow.closed_by)?.name ?? "관리자")
          : null,
        closeChecklistSnapshot: Array.isArray(
          todayOpRow.close_checklist_snapshot,
        )
          ? todayOpRow.close_checklist_snapshot
          : null,
        closingHandoverMemo: todayOpRow.closing_handover_memo,
        noHandoverIssue: todayOpRow.no_handover_issue,
      }
    : null;

  const prevClosed = prevClosedRes.data;
  const prevHandover: HandoverMemoData | null = prevClosed
    ? {
        businessDate: prevClosed.business_date,
        memo: prevClosed.closing_handover_memo,
        noIssue: prevClosed.no_handover_issue,
        closedByName: prevClosed.closed_by
          ? (profileMap.get(prevClosed.closed_by)?.name ?? null)
          : null,
      }
    : null;

  const openManuals: OperationManualItem[] = (
    (openManualsRes.data ?? []) as ManualRow[]
  ).map((m) => ({
    id: m.id,
    title: m.title,
    content: m.description ?? "",
    isRequired: m.is_required,
    displayOrder: m.display_order,
  }));

  const todayShifts: TodayShiftEntry[] = (
    (todayShiftsRes.data ?? []) as ShiftRow[]
  ).map((s) => {
    const staff = profileMap.get(s.profile_id);
    const att = todayAttByProfile.get(s.profile_id);
    return {
      id: s.id,
      profileId: s.profile_id,
      staffName: staff?.name ?? "직원",
      role: staff?.role ?? "CREW",
      scheduledStartAt: s.scheduled_start_at,
      scheduledEndAt: s.scheduled_end_at,
      isOpenShift: hasGrantedOpenPermission(s.is_open_shift, staff?.role),
      isAbsent: s.is_absent,
      clockInAt: att?.clock_in_at ?? null,
      clockOutAt: att?.clock_out_at ?? null,
    };
  });

  // Resolve unlinked past attendances (non-OWNER only) with effective pay_type
  // 프로필이나 급여 확정 월을 읽지 못했으면 사장 제외와 급여 확정 잠금 표시를 보장할 수 없다.
  // 그때는 확인·복구 목록을 보정할 수 있는 상태로 그리지 않고 다시 불러오게 안내한다.
  const adminListDependenciesLoaded =
    !profilesRes.error && confirmedMonthsRes.ok;
  const unlinkedListFailed =
    isAdmin && (!adminListDependenciesLoaded || Boolean(unlinkedAttRes.error));
  const rawUnlinked = unlinkedListFailed
    ? []
    : ((unlinkedAttRes.data ?? []) as AttendanceRow[]).filter(
        (a) => profileMap.get(a.profile_id)?.role !== "OWNER",
      );
  const lockedMonths = new Set(
    confirmedMonthsRes.ok ? confirmedMonthsRes.months : [],
  );

  // 오픈 없는 날 미근무(VOID)로 확인한 기록. 잘못 확인했을 때 실제 근무로 되돌린다. (#64)
  // 사장·매니저만 읽고, 기간 제한 없이 30건씩 나눠 읽는다. 사장 근태는 쿼리에서 뺀다.
  const voidedPage = await loadVoidedAttendancePage({
    client: supabase,
    role: profile.role,
    storeId: profile.storeId,
    todayBusinessDate,
    excludedProfileIds: [...profileMap.values()]
      .filter((p) => p.role === "OWNER")
      .map((p) => p.id),
    dependenciesLoaded: adminListDependenciesLoaded,
    page: parseVoidedPage(params.voidPage),
  });
  const rawVoided = voidedPage.ok ? voidedPage.rows : [];

  const breakDefaults =
    isAdmin && (rawUnlinked.length > 0 || rawVoided.length > 0)
      ? await loadStaffBreakDefaults({
          sessionClient: supabase,
          actorAuthUserId: session.authUserId,
          storeId: profile.storeId,
        })
      : [];

  const operationStates = operationStatesRes.ok ? operationStatesRes.states : [];
  const prevUnclosedDate =
    operationStates.find(
      (op) => op.status === "OPENED" && op.businessDate < todayBusinessDate,
    )?.businessDate ?? null;

  const unlinkedNoOpenAttendances: UnlinkedAttendanceItem[] = rawUnlinked.map(
    (a) => {
      const effectiveTerm = resolveEffectiveBreakDefault(
        breakDefaults,
        a.profile_id,
        a.business_date,
      );
      return {
        id: a.id,
        profileId: a.profile_id,
        staffName: profileMap.get(a.profile_id)?.name ?? "직원",
        businessDate: a.business_date,
        clockInAt: a.clock_in_at,
        clockOutAt: a.clock_out_at,
        payType: effectiveTerm?.payType ?? "HOURLY",
        defaultBreakMinutes: effectiveTerm?.defaultBreakMinutes ?? 0,
        isPayrollLocked: lockedMonths.has(getKstYearMonth(a.business_date)),
      };
    },
  );

  const voidedNoOpenAttendances: VoidedAttendanceItem[] = rawVoided.map((a) => {
    const effectiveTerm = resolveEffectiveBreakDefault(
      breakDefaults,
      a.profile_id,
      a.business_date,
    );
    return {
      id: a.id,
      profileId: a.profile_id,
      staffName: profileMap.get(a.profile_id)?.name ?? "직원",
      businessDate: a.business_date,
      clockInAt: a.clock_in_at,
      clockOutAt: a.clock_out_at,
      breakMinutes: a.break_minutes,
      payType: effectiveTerm?.payType ?? "HOURLY",
      defaultBreakMinutes: effectiveTerm?.defaultBreakMinutes ?? 0,
      isPayrollLocked: lockedMonths.has(getKstYearMonth(a.business_date)),
      voidReason: a.adjustment_reason,
      voidedByName: a.adjusted_by
        ? (profileMap.get(a.adjusted_by)?.name ?? null)
        : null,
    };
  });

  return (
    <OperationsClient
      role={profile.role}
      storeName={session.storeName}
      allowedRadiusM={storeRes.data?.allowed_radius_m ?? 40}
      currentBusinessDate={todayBusinessDate}
      prevUnclosedDate={prevUnclosedDate}
      prevHandover={prevHandover}
      todayOp={todayOp}
      openManuals={openManuals}
      todayShifts={todayShifts}
      myAttendance={myAttendance}
      hasClockedInToday={hasClockedInToday}
      unlinkedNoOpenAttendances={unlinkedNoOpenAttendances}
      unlinkedListFailed={unlinkedListFailed}
      voidedNoOpenAttendances={voidedNoOpenAttendances}
      voidedList={
        voidedPage.ok
          ? {
              status: "loaded",
              total: voidedPage.total,
              page: voidedPage.page,
              pageCount: voidedPage.pageCount,
              // 페이지를 옮겨 온 경우에는 목록을 펼친 채로 보여 준다.
              initiallyOpen: params.voidPage !== undefined,
            }
          : { status: "failed" }
      }
      shiftTimeDefaults={toShiftTimeDefaults(shiftDefaultsRes.data)}
    />
  );
}
