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
} from "@/components/operations/OperationsClient";
import { canAccessRouteForRole } from "@/lib/auth/guards";
import type { UserRole } from "@/types/auth";
import { hasTodayOpenShift, requireActiveSession } from "@/lib/auth/session";
import { resolveEffectiveBreakDefault } from "@/lib/operations/break-minutes";
import {
  loadStaffBreakDefaults,
  loadStoreOperationStates,
} from "@/lib/operations/server-lookups";
import { hasGrantedOpenPermission } from "@/lib/shifts/open-permission";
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

export default async function OperationsPage() {
  const session = await requireActiveSession();
  const { profile } = session;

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
    payrollRunsRes,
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
      : Promise.resolve({ data: [] as AttendanceRow[] }),
    isAdmin
      ? supabase
          .from("payroll_runs")
          .select("year_month")
          .eq("store_id", profile.storeId)
      : Promise.resolve({ data: [] as { year_month: string }[] }),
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
  const rawUnlinked = ((unlinkedAttRes.data ?? []) as AttendanceRow[]).filter(
    (a) => profileMap.get(a.profile_id)?.role !== "OWNER",
  );
  const lockedMonths = new Set(
    ((payrollRunsRes.data ?? []) as { year_month: string }[]).map(
      (r) => r.year_month,
    ),
  );

  const breakDefaults =
    isAdmin && rawUnlinked.length > 0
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
    />
  );
}
