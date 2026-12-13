import type { Metadata } from "next";
import {
  HomeDashboardClient,
  type TodayStaffRow,
} from "@/components/home/HomeDashboardClient";
import type { ActiveAttendanceSummary } from "@/components/attendance/AttendanceSheet";
import type { HandoverMemoData } from "@/components/operations/HandoverPaperCard";
import { requireActiveSession } from "@/lib/auth/session";
import { loadStoreOperationStates } from "@/lib/operations/server-lookups";
import { hasGrantedOpenPermission } from "@/lib/shifts/open-permission";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getKstBusinessDate } from "@/lib/time/business-date";
import type { UserRole } from "@/types/auth";

export const metadata: Metadata = {
  title: "운영 홈",
};

interface StoreRow {
  allowed_radius_m: number;
}

interface HandoverRow {
  business_date: string;
  closing_handover_memo: string | null;
  no_handover_issue: boolean;
  closed_by: string | null;
}

interface ShiftRow {
  profile_id: string;
  scheduled_start_at: string;
  scheduled_end_at: string;
  is_open_shift: boolean;
  is_absent: boolean;
}

interface AttendanceRow {
  id: string;
  business_date: string;
  profile_id: string;
  clock_in_at: string | null;
  clock_out_at: string | null;
  status: "NORMAL" | "ADJUSTED";
  no_open_resolution: string | null;
}

interface ProfileMiniRow {
  id: string;
  name: string;
  role: UserRole;
}

interface SupplyMiniRow {
  urgency: "NORMAL" | "URGENT";
}

export default async function HomePage() {
  const session = await requireActiveSession();
  const { profile, storeName } = session;
  const storeId = profile.storeId;
  const businessDate = getKstBusinessDate();
  const supabase = await createSupabaseServerClient();
  const isManagerOrOwner =
    profile.role === "OWNER" || profile.role === "MANAGER";

  const [
    storeRes,
    operationStatesRes,
    prevClosedOpRes,
    myUnclosedAttRes,
    todayShiftsRes,
    todayAttsRes,
    profilesRes,
    suppliesRes,
    pendingRequestsRes,
  ] = await Promise.all([
    supabase
      .from("stores")
      .select("allowed_radius_m")
      .eq("id", storeId)
      .maybeSingle<StoreRow>(),
    // CREW cannot read daily_operations through RLS (except the open-duty
    // window), so the store status comes from a server-only lookup that only
    // carries the status and open/close times.
    loadStoreOperationStates({
      sessionClient: supabase,
      actorAuthUserId: session.authUserId,
      storeId,
      from: businessDate,
      to: businessDate,
    }),
    // The handover memo stays on the RLS session: only OWNER / MANAGER and the
    // open-duty CREW are allowed to read it.
    supabase
      .from("daily_operations")
      .select(
        "business_date, closing_handover_memo, no_handover_issue, closed_by",
      )
      .eq("store_id", storeId)
      .eq("status", "CLOSED")
      .lt("business_date", businessDate)
      .order("business_date", { ascending: false })
      .limit(1),
    supabase
      .from("attendance_logs")
      .select(
        "id, business_date, profile_id, clock_in_at, clock_out_at, status, no_open_resolution",
      )
      .eq("store_id", storeId)
      .eq("profile_id", profile.id)
      .not("clock_in_at", "is", null)
      .is("clock_out_at", null)
      .or("no_open_resolution.is.null,no_open_resolution.neq.VOID")
      .order("business_date", { ascending: false })
      .limit(1),
    supabase
      .from("shifts")
      .select(
        "profile_id, scheduled_start_at, scheduled_end_at, is_open_shift, is_absent",
      )
      .eq("store_id", storeId)
      .eq("business_date", businessDate),
    supabase
      .from("attendance_logs")
      .select(
        "id, business_date, profile_id, clock_in_at, clock_out_at, status, no_open_resolution",
      )
      .eq("store_id", storeId)
      .eq("business_date", businessDate),
    supabase
      .from("profiles")
      .select("id, name, role")
      .eq("store_id", storeId),
    supabase
      .from("supply_requests")
      .select("urgency")
      .eq("store_id", storeId)
      .eq("status", "NEEDED"),
    isManagerOrOwner
      ? supabase
          .from("shifts")
          .select("id", { count: "exact", head: true })
          .eq("store_id", storeId)
          .eq("request_status", "PENDING")
      : Promise.resolve({ count: 0 }),
  ]);

  const allowedRadiusM = storeRes.data?.allowed_radius_m ?? 40;
  const operationStates = operationStatesRes.ok ? operationStatesRes.states : [];
  const openOp = operationStates.find((op) => op.status === "OPENED") ?? null;
  const todayOp =
    operationStates.find((op) => op.businessDate === businessDate) ?? null;

  const prevUnclosedOp =
    openOp && openOp.businessDate !== businessDate
      ? {
          id: openOp.id,
          businessDate: openOp.businessDate,
          openedAt: openOp.openedAt,
        }
      : null;

  const profileMap = new Map<string, ProfileMiniRow>();
  for (const row of (profilesRes.data as ProfileMiniRow[] | null) ?? []) {
    profileMap.set(row.id, row);
  }

  const prevClosedRow =
    ((prevClosedOpRes.data as HandoverRow[] | null) ?? [])[0] ?? null;
  const prevHandover: HandoverMemoData | null = prevClosedRow
    ? {
        businessDate: prevClosedRow.business_date,
        memo: prevClosedRow.closing_handover_memo,
        noIssue: prevClosedRow.no_handover_issue,
        closedByName: prevClosedRow.closed_by
          ? (profileMap.get(prevClosedRow.closed_by)?.name ?? null)
          : null,
      }
    : null;

  const todayAtts = ((todayAttsRes.data as AttendanceRow[] | null) ?? []).filter(
    (a) => a.no_open_resolution !== "VOID",
  );
  const myUnclosedRow = (
    (myUnclosedAttRes.data as AttendanceRow[] | null) ?? []
  ).find((a) => a.no_open_resolution !== "VOID");
  const myTodayAttRow = todayAtts.find((a) => a.profile_id === profile.id);

  const activeAttSource = myUnclosedRow ?? myTodayAttRow ?? null;
  const myAttendance: ActiveAttendanceSummary | null = activeAttSource
    ? {
        id: activeAttSource.id,
        businessDate: activeAttSource.business_date,
        clockInAt: activeAttSource.clock_in_at,
        clockOutAt: activeAttSource.clock_out_at,
        status: activeAttSource.status,
      }
    : null;

  const todayShifts = (todayShiftsRes.data as ShiftRow[] | null) ?? [];
  const isCrewOpenShiftToday =
    profile.role === "CREW" &&
    todayShifts.some(
      (s) =>
        s.profile_id === profile.id && s.is_open_shift && !s.is_absent,
    );

  // Merge today's shifts + today's attendances by profile_id
  const workerMap = new Map<string, TodayStaffRow>();
  for (const s of todayShifts) {
    const p = profileMap.get(s.profile_id);
    if (!p) continue;
    workerMap.set(s.profile_id, {
      profileId: s.profile_id,
      name: p.name,
      role: p.role,
      isOpenShift: hasGrantedOpenPermission(s.is_open_shift, p.role),
      isAbsent: s.is_absent,
      scheduledStartAt: s.scheduled_start_at,
      scheduledEndAt: s.scheduled_end_at,
      clockInAt: null,
      clockOutAt: null,
      attendanceStatus: null,
    });
  }
  for (const a of todayAtts) {
    const existing = workerMap.get(a.profile_id);
    if (existing) {
      existing.clockInAt = a.clock_in_at;
      existing.clockOutAt = a.clock_out_at;
      existing.attendanceStatus = a.status;
    } else {
      const p = profileMap.get(a.profile_id);
      if (!p) continue;
      workerMap.set(a.profile_id, {
        profileId: a.profile_id,
        name: p.name,
        role: p.role,
        isOpenShift: false,
        isAbsent: false,
        scheduledStartAt: null,
        scheduledEndAt: null,
        clockInAt: a.clock_in_at,
        clockOutAt: a.clock_out_at,
        attendanceStatus: a.status,
      });
    }
  }

  const todayWorkers = Array.from(workerMap.values()).sort((a, b) => {
    const aWorking = a.clockInAt && !a.clockOutAt ? 0 : 1;
    const bWorking = b.clockInAt && !b.clockOutAt ? 0 : 1;
    if (aWorking !== bWorking) return aWorking - bWorking;
    return a.name.localeCompare(b.name, "ko");
  });

  const supplies = (suppliesRes.data as SupplyMiniRow[] | null) ?? [];
  const pendingSupplyCount = supplies.length;
  const urgentSupplyCount = supplies.filter((s) => s.urgency === "URGENT").length;

  return (
    <HomeDashboardClient
      profile={profile}
      storeName={storeName}
      allowedRadiusM={allowedRadiusM}
      businessDate={businessDate}
      operation={
        todayOp
          ? {
              id: todayOp.id,
              businessDate: todayOp.businessDate,
              status: todayOp.status,
              openedAt: todayOp.openedAt,
              closedAt: todayOp.closedAt,
            }
          : null
      }
      prevUnclosedOp={prevUnclosedOp}
      prevHandover={prevHandover}
      myAttendance={myAttendance}
      isCrewOpenShiftToday={isCrewOpenShiftToday}
      todayWorkers={todayWorkers}
      pendingSupplyCount={pendingSupplyCount}
      urgentSupplyCount={urgentSupplyCount}
      pendingShiftRequestCount={pendingRequestsRes.count ?? 0}
    />
  );
}
