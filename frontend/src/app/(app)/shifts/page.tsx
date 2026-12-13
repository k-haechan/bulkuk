import type { Metadata } from "next";
import {
  ShiftsClient,
  type ShiftItemData,
  type ShiftStaffOption,
} from "@/components/shifts/ShiftsClient";
import { requireActiveSession } from "@/lib/auth/session";
import {
  loadConfirmedPayrollMonths,
  loadStoreOperationStates,
} from "@/lib/operations/server-lookups";
import {
  isOperationHistoryComplete,
  toWeekAttendances,
  type DayOperation,
  type WeekAttendanceRow,
} from "@/lib/shifts/day-records";
import { hasGrantedOpenPermission } from "@/lib/shifts/open-permission";
import {
  SHIFT_TIME_DEFAULT_COLUMNS,
  toShiftTimeDefaults,
  type ShiftTimeDefaultsRow,
} from "@/lib/shifts/time-range";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getKstBusinessDate } from "@/lib/time/business-date";
import type { UserRole } from "@/types/auth";

export const metadata: Metadata = {
  title: "근무표",
};

interface ShiftsPageProps {
  searchParams: Promise<{ tab?: string; week?: string }>;
}

interface ProfileRow {
  id: string;
  name: string;
  role: UserRole;
  is_active: boolean;
}

interface ShiftRow {
  id: string;
  profile_id: string;
  business_date: string;
  scheduled_start_at: string;
  scheduled_end_at: string;
  is_open_shift: boolean;
  is_absent: boolean;
  absent_note: string | null;
  request_status: "NONE" | "PENDING" | "APPROVED" | "REJECTED";
  requested_substitute_id: string | null;
  requested_start_at: string | null;
  requested_end_at: string | null;
  request_note: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
}

function getMondayOfWeek(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return dateStr;
  const dt = new Date(
    Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])),
  );
  const day = dt.getUTCDay(); // 0=Sun..6=Sat
  const diff = day === 0 ? -6 : 1 - day;
  dt.setUTCDate(dt.getUTCDate() + diff);
  return dt.toISOString().slice(0, 10);
}

function getWeekDates(mondayStr: string): string[] {
  const [y = 2026, m = 1, d = 1] = mondayStr.split("-").map(Number);
  return Array.from({ length: 7 }, (_, i) =>
    new Date(Date.UTC(y, m - 1, d + i)).toISOString().slice(0, 10),
  );
}

export default async function ShiftsPage({ searchParams }: ShiftsPageProps) {
  const session = await requireActiveSession();
  const { profile } = session;
  const params = await searchParams;
  const todayBusinessDate = getKstBusinessDate();

  const weekStartDate =
    params.week && /^\d{4}-\d{2}-\d{2}$/.test(params.week)
      ? getMondayOfWeek(params.week)
      : getMondayOfWeek(todayBusinessDate);
  const weekDates = getWeekDates(weekStartDate);
  const weekEndDate = weekDates[6];
  const initialTab: "schedule" | "requests" =
    params.tab === "requests" ? "requests" : "schedule";
  const isAdmin = profile.role === "OWNER" || profile.role === "MANAGER";

  const minLookupDate =
    weekStartDate < todayBusinessDate ? weekStartDate : todayBusinessDate;
  const supabase = await createSupabaseServerClient();

  const [
    profilesRes,
    weekShiftsRes,
    requestShiftsRes,
    myUpcomingShiftsRes,
    operationStatesRes,
    attRes,
    confirmedMonthsRes,
    shiftDefaultsRes,
  ] = await Promise.all([
    supabase
      .from("profiles")
      .select("id, name, role, is_active")
      .eq("store_id", profile.storeId)
      .order("name", { ascending: true }),
    supabase
      .from("shifts")
      .select(
        "id, profile_id, business_date, scheduled_start_at, scheduled_end_at, is_open_shift, is_absent, absent_note, request_status, requested_substitute_id, requested_start_at, requested_end_at, request_note, reviewed_by, reviewed_at",
      )
      .eq("store_id", profile.storeId)
      .gte("business_date", weekStartDate)
      .lte("business_date", weekEndDate)
      .order("business_date", { ascending: true })
      .order("is_open_shift", { ascending: false })
      .order("scheduled_start_at", { ascending: true }),
    (() => {
      let query = supabase
        .from("shifts")
        .select(
          "id, profile_id, business_date, scheduled_start_at, scheduled_end_at, is_open_shift, is_absent, absent_note, request_status, requested_substitute_id, requested_start_at, requested_end_at, request_note, reviewed_by, reviewed_at",
        )
        .eq("store_id", profile.storeId)
        .neq("request_status", "NONE")
        .order("business_date", { ascending: false })
        .limit(40);
      if (!isAdmin) {
        query = query.eq("profile_id", profile.id);
      }
      return query;
    })(),
    profile.role !== "OWNER"
      ? supabase
          .from("shifts")
          .select(
            "id, profile_id, business_date, scheduled_start_at, scheduled_end_at, is_open_shift, is_absent, absent_note, request_status, requested_substitute_id, requested_start_at, requested_end_at, request_note, reviewed_by, reviewed_at",
          )
          .eq("store_id", profile.storeId)
          .eq("profile_id", profile.id)
          .gte("business_date", todayBusinessDate)
          .eq("is_absent", false)
          .neq("request_status", "PENDING")
          .order("business_date", { ascending: true })
          .limit(30)
      : Promise.resolve({ data: [] as ShiftRow[] }),
    // CREW cannot read CLOSED daily_operations through RLS, so closed days come
    // from the server-only state lookup. A closed day is never in the future.
    loadStoreOperationStates({
      sessionClient: supabase,
      actorAuthUserId: session.authUserId,
      storeId: profile.storeId,
      from: minLookupDate,
      to: todayBusinessDate,
    }),
    supabase
      .from("attendance_logs")
      .select(
        "profile_id, business_date, clock_in_at, clock_out_at, break_minutes, status, no_open_resolution",
      )
      .eq("store_id", profile.storeId)
      .gte("business_date", minLookupDate),
    // payroll_runs 의 RLS 는 사장 전용이라 매니저 세션으로는 읽을 수 없다. 사장·매니저는
    // 서버 전용 조회로 확정한 달을 읽는다. 크루 화면은 이 값을 쓰지 않아 조회하지 않는다.
    // 읽지 못하면 잠금 표시 없이 그리고 저장은 RPC 가 PAYROLL_LOCKED 로 거부한다.
    // (#64 · ADR-0027)
    loadConfirmedPayrollMonths({
      sessionClient: supabase,
      actorAuthUserId: session.authUserId,
      storeId: profile.storeId,
      role: profile.role,
    }),
    // 기본 근무 시간은 따로 읽는다. 열을 못 읽어도(마이그레이션 적용 전 등)
    // 근무표는 그대로 뜨고 슬라이더만 코드 기본값으로 시작한다. (Issue #80)
    supabase
      .from("stores")
      .select(SHIFT_TIME_DEFAULT_COLUMNS)
      .eq("id", profile.storeId)
      .maybeSingle<ShiftTimeDefaultsRow>(),
  ]);
  const shiftTimeDefaults = toShiftTimeDefaults(shiftDefaultsRes.data);

  const profileMap = new Map<string, ProfileRow>();
  const staffOptions: ShiftStaffOption[] = [];
  for (const row of (profilesRes.data ?? []) as ProfileRow[]) {
    profileMap.set(row.id, row);
    // 배정·대타 선택지는 재직 중인 직원만 쓴다. 퇴사자는 클라이언트로 보내지 않는다. (#33)
    // 지난 일정에 표시할 이름은 위 profileMap 으로 서버에서 이미 풀어 둔다.
    if (!row.is_active) {
      continue;
    }
    staffOptions.push({
      id: row.id,
      name: row.name,
      role: row.role,
      isActive: row.is_active,
    });
  }

  const operationStates = operationStatesRes.ok ? operationStatesRes.states : [];
  const closedDateSet = new Set(
    operationStates
      .filter((op) => op.status === "CLOSED")
      .map((op) => op.businessDate),
  );
  const lockedMonthSet = new Set(
    confirmedMonthsRes.ok ? confirmedMonthsRes.months : [],
  );
  const attendanceRows = (attRes.data ?? []) as WeekAttendanceRow[];
  const attendedKeys = new Set<string>();
  for (const row of attendanceRows) {
    if (row.no_open_resolution !== "VOID") {
      attendedKeys.add(`${row.profile_id}:${row.business_date}`);
    }
  }
  // 주간 캘린더에 보여 줄 출퇴근 기록과 영업일 상태(Issue #74).
  // 크루는 RLS에 따라 본인 출퇴근 기록만 받는다.
  const weekAttendances = toWeekAttendances(
    attendanceRows,
    weekDates,
    (profileId) => profileMap.get(profileId)?.name,
  );
  const weekOperations: DayOperation[] = operationStates
    .filter((op) => weekDates.includes(op.businessDate))
    .map((op) => ({
      businessDate: op.businessDate,
      status: op.status,
      openedAt: op.openedAt,
      closedAt: op.closedAt,
    }));

  function mapShift(row: ShiftRow): ShiftItemData {
    return {
      id: row.id,
      profileId: row.profile_id,
      staffName: profileMap.get(row.profile_id)?.name ?? "직원",
      businessDate: row.business_date,
      scheduledStartAt: row.scheduled_start_at,
      scheduledEndAt: row.scheduled_end_at,
      isOpenShift: hasGrantedOpenPermission(
        row.is_open_shift,
        profileMap.get(row.profile_id)?.role,
      ),
      isAbsent: row.is_absent,
      absentNote: row.absent_note,
      requestStatus: row.request_status,
      requestedSubstituteId: row.requested_substitute_id,
      requestedSubstituteName: row.requested_substitute_id
        ? (profileMap.get(row.requested_substitute_id)?.name ?? "직원")
        : null,
      requestedStartAt: row.requested_start_at,
      requestedEndAt: row.requested_end_at,
      requestNote: row.request_note,
      reviewedByName: row.reviewed_by
        ? (profileMap.get(row.reviewed_by)?.name ?? null)
        : null,
      reviewedAt: row.reviewed_at,
      hasAttendance: attendedKeys.has(`${row.profile_id}:${row.business_date}`),
      isDateClosed: closedDateSet.has(row.business_date),
      isPayrollLocked: lockedMonthSet.has(row.business_date.slice(0, 7)),
    };
  }

  const weekShifts = ((weekShiftsRes.data ?? []) as ShiftRow[]).map(mapShift);

  const requestShifts = ((requestShiftsRes.data ?? []) as ShiftRow[])
    .map(mapShift)
    .sort((a, b) => {
      if (a.requestStatus === "PENDING" && b.requestStatus !== "PENDING") {
        return -1;
      }
      if (a.requestStatus !== "PENDING" && b.requestStatus === "PENDING") {
        return 1;
      }
      return b.businessDate.localeCompare(a.businessDate);
    });

  const myEligibleShifts = ((myUpcomingShiftsRes.data ?? []) as ShiftRow[])
    .map(mapShift)
    .filter(
      (s) => !s.isDateClosed && !s.isPayrollLocked && !s.hasAttendance && !s.isAbsent,
    );

  return (
    <ShiftsClient
      key={weekStartDate}
      storeName={session.storeName}
      actorProfileId={profile.id}
      actorRole={profile.role}
      todayBusinessDate={todayBusinessDate}
      weekStartDate={weekStartDate}
      weekDates={weekDates}
      initialTab={initialTab}
      closedDates={Array.from(closedDateSet)}
      lockedMonths={Array.from(lockedMonthSet)}
      operations={weekOperations}
      operationsLoaded={isOperationHistoryComplete(operationStatesRes, isAdmin)}
      weekAttendances={weekAttendances}
      attendancesLoaded={!attRes.error}
      shiftTimeDefaults={shiftTimeDefaults}
      staffOptions={staffOptions}
      weekShifts={weekShifts}
      requestShifts={requestShifts}
      myEligibleShifts={myEligibleShifts}
    />
  );
}
