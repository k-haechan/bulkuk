"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import {
  lookupStoreProfileName,
  pickRpcText,
  UNKNOWN_PROFILE_NAME,
} from "@/lib/auth/profile-name";
import { getAuthSessionState } from "@/lib/auth/session";
import {
  buildAttendanceAdjustedPayload,
  buildAttendanceCheckPayload,
  buildStoreClosedPayload,
  buildStoreOpenedPayload,
  notifyDiscord,
} from "@/lib/discord/notify";
import { verifyGpsWithinRadius } from "@/lib/gps/verify";
import {
  validateBreakMinutesMap,
  type BreakMapAttendance,
} from "@/lib/operations/break-minutes";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getKstBusinessDate } from "@/lib/time/business-date";

export interface ChecklistItemInput {
  manual_id: string;
  checked: boolean;
}

export interface GpsFixInput {
  latitude: number;
  longitude: number;
}

interface StoreGpsRow {
  latitude: number;
  longitude: number;
  allowed_radius_m: number;
}

interface OpenStoreRpcResponse {
  operation_id: string;
  business_date: string;
  opened_at: string;
  linked_attendance_count: number;
}

interface CloseStoreRpcResponse {
  operation_id: string;
  business_date: string;
  closed_at: string;
  self_clocked_out: boolean;
  pending_supplies_count: number;
  urgent_supplies_count: number;
}

/**
 * adjust_attendance 반환값. 이름·시각은 20261209000100 부터, 이전 확인 결과
 * (`previous_resolution`)는 20261217000100 부터 내려온다.
 */
interface AdjustAttendanceRpcResponse {
  business_date?: string | null;
  status?: string | null;
  break_minutes?: number | null;
  no_open_resolution?: string | null;
  previous_resolution?: string | null;
  target_name?: string | null;
  clock_in_at?: string | null;
  clock_out_at?: string | null;
}

export type OperationActionResult<T = Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; code?: string; message: string };

function mapOperationsRpcError(raw: string): { code: string; message: string } {
  const upper = raw.toUpperCase();
  if (upper.includes("INACTIVE_PROFILE")) {
    return { code: "INACTIVE_PROFILE", message: "비활성화된 계정으로는 실행할 수 없습니다." };
  }
  if (upper.includes("FORBIDDEN_ROLE")) {
    return { code: "FORBIDDEN_ROLE", message: "이 작업을 실행할 권한이 없습니다." };
  }
  if (upper.includes("PREV_HANDOVER_CONFIRM_REQUIRED")) {
    return {
      code: "PREV_HANDOVER_CONFIRM_REQUIRED",
      message: "전일 마감 전달사항 확인을 체크해 주세요.",
    };
  }
  if (upper.includes("PREV_OPERATION_UNCLOSED")) {
    return {
      code: "PREV_OPERATION_UNCLOSED",
      message: "이전 영업일 마감을 먼저 완료해 주세요.",
    };
  }
  if (upper.includes("OPERATION_ALREADY_OPEN")) {
    return {
      code: "OPERATION_ALREADY_OPEN",
      message: "이미 오픈된 영업일입니다.",
    };
  }
  if (upper.includes("OPERATION_CLOSED") || upper.includes("OPERATION_ALREADY_CLOSED")) {
    return {
      code: "OPERATION_CLOSED",
      message: "이미 마감한 영업일입니다.",
    };
  }
  if (upper.includes("CLOCK_IN_REQUIRED_FOR_OPEN")) {
    return {
      code: "CLOCK_IN_REQUIRED_FOR_OPEN",
      message: "먼저 출근 체크를 완료한 뒤 매장을 오픈해 주세요.",
    };
  }
  if (upper.includes("OPEN_SHIFT_ASSIGNMENT_REQUIRED")) {
    return {
      code: "OPEN_SHIFT_ASSIGNMENT_REQUIRED",
      message: "오늘 오픈 권한을 받은 근무자만 매장을 오픈할 수 있습니다.",
    };
  }
  if (upper.includes("REQUIRED_OPEN_MANUAL_UNCHECKED")) {
    return {
      code: "REQUIRED_OPEN_MANUAL_UNCHECKED",
      message: "필수 오픈 매뉴얼 항목을 모두 체크해 주세요.",
    };
  }
  if (upper.includes("REQUIRED_CLOSE_MANUAL_UNCHECKED")) {
    return {
      code: "REQUIRED_CLOSE_MANUAL_UNCHECKED",
      message: "필수 마감 매뉴얼 항목을 모두 체크해 주세요.",
    };
  }
  if (upper.includes("UNCLOSED_ATTENDANCE_EXISTS")) {
    return {
      code: "UNCLOSED_ATTENDANCE_EXISTS",
      message: "퇴근 미체크 근무자가 남아 있어 마감할 수 없습니다.",
    };
  }
  if (upper.includes("UNRESOLVED_SHIFT_EXISTS")) {
    return {
      code: "UNRESOLVED_SHIFT_EXISTS",
      message: "미출근 근무 예정자를 출퇴근 기입 또는 미근무 처리해 주세요.",
    };
  }
  if (upper.includes("INVALID_BREAK_MINUTES") || upper.includes("BREAK_EXCEEDS_WORK_DURATION")) {
    return {
      code: "INVALID_BREAK_MINUTES",
      message: "휴게시간은 0분 이상이며 총 근무시간을 넘을 수 없습니다.",
    };
  }
  if (upper.includes("HANDOVER_MEMO_REQUIRED")) {
    return {
      code: "HANDOVER_MEMO_REQUIRED",
      message: "내일 오픈 전달사항을 입력하거나 특이사항 없음을 체크해 주세요.",
    };
  }
  if (upper.includes("NOT_CLOCKED_IN")) {
    return {
      code: "NOT_CLOCKED_IN",
      message: "동시 퇴근 체크 대상 출근 기록이 없습니다.",
    };
  }
  if (upper.includes("PAYROLL_LOCKED")) {
    return {
      code: "PAYROLL_LOCKED",
      message: "이미 급여가 확정된 월의 기록은 변경할 수 없습니다.",
    };
  }
  if (upper.includes("SHIFT_ALREADY_ATTENDED")) {
    return {
      code: "SHIFT_ALREADY_ATTENDED",
      message: "이미 출근 기록이 있는 직원은 미근무 처리할 수 없습니다.",
    };
  }
  if (upper.includes("ADJUSTMENT_BUSINESS_DATE_IN_FUTURE")) {
    return {
      code: "ADJUSTMENT_BUSINESS_DATE_IN_FUTURE",
      message: "아직 오지 않은 영업일의 출퇴근 기록은 보정할 수 없습니다.",
    };
  }
  if (upper.includes("CLOCK_IN_OUTSIDE_BUSINESS_DATE")) {
    return {
      code: "CLOCK_IN_OUTSIDE_BUSINESS_DATE",
      message:
        "출근 시각은 해당 영업일(당일 06:00 ~ 다음 날 06:00) 안이어야 합니다.",
    };
  }
  if (upper.includes("CLOCK_TIME_IN_FUTURE")) {
    return {
      code: "CLOCK_TIME_IN_FUTURE",
      message: "현재 시각보다 늦은 출퇴근 시각은 입력할 수 없습니다.",
    };
  }
  if (upper.includes("ATTENDANCE_SPAN_TOO_LONG")) {
    return {
      code: "ATTENDANCE_SPAN_TOO_LONG",
      message: "퇴근 시각은 출근 후 24시간 이내여야 합니다.",
    };
  }
  if (upper.includes("COMPLETED_ATTENDANCE_REQUIRED")) {
    return {
      code: "COMPLETED_ATTENDANCE_REQUIRED",
      message: "퇴근 체크까지 끝난 기록만 휴게시간을 수정할 수 있습니다.",
    };
  }
  if (upper.includes("VOID_ATTENDANCE_NOT_ADJUSTABLE")) {
    return {
      code: "VOID_ATTENDANCE_NOT_ADJUSTABLE",
      message: "미근무(무효)로 확인한 출퇴근 기록은 시각을 다시 입력할 수 없습니다.",
    };
  }
  if (upper.includes("INVALID_CLOCK_ORDER")) {
    return {
      code: "INVALID_CLOCK_ORDER",
      message: "퇴근 시각은 출근 시각보다 늦어야 합니다.",
    };
  }
  if (upper.includes("ADJUSTMENT_REASON_REQUIRED")) {
    return {
      code: "ADJUSTMENT_REASON_REQUIRED",
      message: "보정 사유를 입력해 주세요.",
    };
  }
  if (upper.includes("BREAK_MINUTES_REQUIRED")) {
    return {
      code: "BREAK_MINUTES_REQUIRED",
      message: "시급제 직원은 실제 휴게시간(분)을 입력해 주세요.",
    };
  }
  return {
    code: "OPERATION_ERROR",
    message: "요청 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.",
  };
}

export async function openStoreAction(input: {
  prevHandoverConfirmed: boolean;
  checklist: ChecklistItemInput[];
  gps?: GpsFixInput | null;
}): Promise<
  OperationActionResult<{
    operationId: string;
    businessDate: string;
    linkedAttendanceCount: number;
  }>
> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "재직 중인 로그인 계정이 필요합니다." };
  }

  const { profile, authUserId } = session;
  const admin = createSupabaseAdminClient();

  // OWNER without today's clock-in must pass server-side GPS verification via shared lib/gps/verify.ts
  if (profile.role === "OWNER") {
    const bdate = getKstBusinessDate();
    const { data: ownerAtt } = await admin
      .from("attendance_logs")
      .select("id")
      .eq("store_id", profile.storeId)
      .eq("business_date", bdate)
      .eq("profile_id", profile.id)
      .not("clock_in_at", "is", null)
      .limit(1);

    const hasClockedInToday = Boolean(ownerAtt && ownerAtt.length > 0);
    if (!hasClockedInToday) {
      if (!input.gps) {
        return {
          ok: false,
          code: "GPS_REQUIRED",
          message: "사장님 미출근 상태 오픈은 매장 반경 내 GPS 확인이 필요합니다.",
        };
      }
      const { data: store } = await admin
        .from("stores")
        .select("latitude, longitude, allowed_radius_m")
        .eq("id", profile.storeId)
        .maybeSingle<StoreGpsRow>();

      if (!store) {
        return { ok: false, message: "매장 위치 정보를 확인하지 못했습니다." };
      }

      const gpsResult = verifyGpsWithinRadius({
        userLatitude: input.gps.latitude,
        userLongitude: input.gps.longitude,
        storeLatitude: store.latitude,
        storeLongitude: store.longitude,
        allowedRadiusM: store.allowed_radius_m,
      });

      if (!gpsResult.ok) {
        return {
          ok: false,
          code: gpsResult.code,
          message:
            gpsResult.code === "OUT_OF_RADIUS" && gpsResult.distanceM !== null
              ? `매장 허용 반경(${gpsResult.allowedRadiusM}m) 밖에서는 오픈할 수 없습니다 (현재 약 ${gpsResult.distanceM.toFixed(1)}m).`
              : "유효한 GPS 좌표가 아닙니다.",
        };
      }
    }
  }

  const { data, error } = await admin.rpc("open_store", {
    p_actor_auth_user_id: authUserId,
    p_prev_handover_confirmed: input.prevHandoverConfirmed,
    p_open_checklist_snapshot: input.checklist,
  });

  if (error || !data) {
    const mapped = mapOperationsRpcError(error?.message ?? "");
    return { ok: false, code: mapped.code, message: mapped.message };
  }

  const result = data as OpenStoreRpcResponse;
  const checkedCount = input.checklist.filter((c) => c.checked).length;

  after(() =>
    notifyDiscord(
      "OPERATIONS",
      buildStoreOpenedPayload({
        businessDate: result.business_date,
        actorName: profile.name,
        actorRole: profile.role,
        openedAt: result.opened_at,
        checkedCount,
        totalManuals: input.checklist.length,
        linkedAttendanceCount: result.linked_attendance_count,
      }),
    ),
  );

  revalidatePath("/");
  revalidatePath("/operations");
  revalidatePath("/operations/close");

  return {
    ok: true,
    operationId: result.operation_id,
    businessDate: result.business_date,
    linkedAttendanceCount: result.linked_attendance_count,
  };
}

export async function adjustAttendanceAction(input: {
  targetProfileId: string;
  businessDate: string;
  clockInAt?: string | null;
  clockOutAt?: string | null;
  breakMinutes?: number | null;
  reason?: string | null;
  noOpenResolution?: "WORKED" | "VOID" | null;
  breakOnly?: boolean;
}): Promise<OperationActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }
  if (session.profile.role !== "OWNER" && session.profile.role !== "MANAGER") {
    return { ok: false, message: "사장 또는 매니저만 근태를 보정할 수 있습니다." };
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("adjust_attendance", {
    p_actor_auth_user_id: session.authUserId,
    p_target_profile_id: input.targetProfileId,
    p_business_date: input.businessDate,
    p_clock_in_at: input.clockInAt ?? null,
    p_clock_out_at: input.clockOutAt ?? null,
    p_break_minutes:
      input.breakMinutes === undefined ? null : input.breakMinutes,
    p_reason: input.reason ?? null,
    p_no_open_resolution: input.noOpenResolution ?? null,
    p_break_only: Boolean(input.breakOnly),
  });

  if (error) {
    const mapped = mapOperationsRpcError(error.message);
    return { ok: false, code: mapped.code, message: mapped.message };
  }

  // 알림에는 RPC 응답 값을 쓴다. 영업일·시각은 RPC 검증을 통과한 입력값을 그대로 돌려받은 것이고, 대상 이름은 RPC 가 DB 에서 읽은 값이다.
  // (#33 M-12 · #56) 휴게만 고친 경우도 보정 기록이 남으므로 같은 알림을 보낸다. (#33 M-2 · ADR-0012)
  const result = (data ?? {}) as AdjustAttendanceRpcResponse;
  const businessDate = pickRpcText(result.business_date);
  const { storeId, name: actorName, role: actorRole } = session.profile;
  const trimmedReason = input.reason?.trim() || "관리자 보정";
  const reason =
    input.breakOnly && typeof result.break_minutes === "number"
      ? `휴게 ${result.break_minutes}분으로 수정 · ${trimmedReason}`
      : trimmedReason;

  after(async () => {
    if (!businessDate) {
      return;
    }
    const targetName =
      pickRpcText(result.target_name) ??
      (await lookupStoreProfileName(admin, storeId, input.targetProfileId)) ??
      UNKNOWN_PROFILE_NAME;
    await notifyDiscord(
      "ATTENDANCE_SHIFT",
      buildAttendanceAdjustedPayload({
        businessDate,
        targetName,
        actorName,
        actorRole,
        reason,
        resolution: input.noOpenResolution ?? null,
        // 복구 여부는 화면이 보낸 값이 아니라 RPC 가 잠금 안에서 읽은 이전 확인 결과로 정한다.
        recoveredFromVoid:
          result.previous_resolution === "VOID" &&
          result.no_open_resolution === "WORKED",
        clockInAt: result.clock_in_at ?? input.clockInAt ?? null,
        clockOutAt: result.clock_out_at ?? input.clockOutAt ?? null,
      }),
    );
  });

  revalidatePath("/");
  revalidatePath("/operations");
  revalidatePath("/operations/close");
  revalidatePath("/payroll");
  revalidatePath("/admin");
  // 근무표 주간 캘린더는 미근무(VOID) 확인과 복구 결과를 그대로 보여 준다.
  revalidatePath("/shifts");

  return { ok: true };
}

/**
 * 마감할 영업일의 근태를 휴게 맵 검증용으로 읽는다(이름과 출퇴근 시각만).
 * 읽지 못하면 `null`을 돌려주고, 검증은 정수·부호만 본 뒤 나머지를 RPC 에 맡긴다.
 */
async function loadBreakMapAttendances(
  admin: ReturnType<typeof createSupabaseAdminClient>,
  storeId: string,
  operationId: string,
): Promise<BreakMapAttendance[] | null> {
  try {
    const [attRes, profilesRes] = await Promise.all([
      admin
        .from("attendance_logs")
        .select("id, profile_id, clock_in_at, clock_out_at")
        .eq("store_id", storeId)
        .eq("operation_id", operationId),
      admin.from("profiles").select("id, name").eq("store_id", storeId),
    ]);
    if (attRes.error || !attRes.data) return null;

    const nameById = new Map<string, string>();
    for (const row of (profilesRes.data ?? []) as { id: string; name: string }[]) {
      nameById.set(row.id, row.name);
    }
    return (
      attRes.data as {
        id: string;
        profile_id: string;
        clock_in_at: string | null;
        clock_out_at: string | null;
      }[]
    ).map((row) => ({
      attendanceId: row.id,
      profileId: row.profile_id,
      staffName: nameById.get(row.profile_id) ?? "직원",
      clockInAt: row.clock_in_at,
      clockOutAt: row.clock_out_at,
    }));
  } catch {
    return null;
  }
}

export async function markShiftAbsentAction(input: {
  shiftId: string;
  absentNote: string;
}): Promise<OperationActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }
  if (session.profile.role !== "OWNER" && session.profile.role !== "MANAGER") {
    return { ok: false, message: "사장 또는 매니저만 미근무 처리할 수 있습니다." };
  }

  const note = input.absentNote.trim();
  if (!note) {
    return { ok: false, message: "미근무 사유를 입력해 주세요." };
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin.rpc("mark_shift_absent", {
    p_actor_auth_user_id: session.authUserId,
    p_shift_id: input.shiftId,
    p_absent_note: note,
  });

  if (error) {
    const mapped = mapOperationsRpcError(error.message);
    return { ok: false, code: mapped.code, message: mapped.message };
  }

  revalidatePath("/");
  revalidatePath("/operations");
  revalidatePath("/operations/close");
  revalidatePath("/shifts");

  return { ok: true };
}

export async function closeStoreAction(input: {
  operationId: string;
  attendanceConfirmed: boolean;
  breakMinutesMap: Record<string, number>;
  checklist: ChecklistItemInput[];
  closingHandoverMemo: string | null;
  noHandoverIssue: boolean;
  clockOutSelf: boolean;
  selfGps?: GpsFixInput | null;
}): Promise<
  OperationActionResult<{
    businessDate: string;
    closedAt: string;
    selfClockedOut: boolean;
  }>
> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }
  if (session.profile.role !== "OWNER" && session.profile.role !== "MANAGER") {
    return { ok: false, message: "사장 또는 매니저만 일일 마감을 완료할 수 있습니다." };
  }

  const admin = createSupabaseAdminClient();
  let selfDistanceM: number | null = null;

  // 휴게 맵은 브라우저가 보낸 값이다. RPC 는 값을 정수로 바꾼 뒤에 범위를 검사하므로,
  // 정수가 아닌 값은 형 변환 오류로 실패해 일반 오류 문구만 나온다. 먼저 검사해 직원 이름이
  // 들어간 문구로 돌려준다. 범위 조건은 RPC 와 같다(0 이상, 그 근무 시간 이하). (#47)
  const rawBreakMap: unknown = input.breakMinutesMap;
  const hasBreakInput =
    typeof rawBreakMap === "object" &&
    rawBreakMap !== null &&
    Object.keys(rawBreakMap).length > 0;
  const breakCheck = validateBreakMinutesMap(
    rawBreakMap,
    hasBreakInput
      ? await loadBreakMapAttendances(
          admin,
          session.profile.storeId,
          input.operationId,
        )
      : null,
  );
  if (!breakCheck.ok) {
    return { ok: false, code: breakCheck.code, message: breakCheck.message };
  }

  if (input.clockOutSelf) {
    if (session.profile.role !== "MANAGER") {
      return {
        ok: false,
        code: "SELF_CLOCK_OUT_ONLY_FOR_MANAGER",
        message: "동시 퇴근 체크는 매니저 단독 마감 시에만 사용할 수 있습니다.",
      };
    }
    if (!input.selfGps) {
      return {
        ok: false,
        code: "GPS_REQUIRED",
        message: "동시 퇴근 체크를 위해 GPS 위치 확인이 필요합니다.",
      };
    }

    const supabase = await createSupabaseServerClient();
    const { data: store } = await supabase
      .from("stores")
      .select("latitude, longitude, allowed_radius_m")
      .eq("id", session.profile.storeId)
      .maybeSingle<StoreGpsRow>();

    if (!store) {
      return { ok: false, message: "매장 위치 정보를 확인하지 못했습니다." };
    }

    const gpsCheck = verifyGpsWithinRadius({
      userLatitude: input.selfGps.latitude,
      userLongitude: input.selfGps.longitude,
      storeLatitude: store.latitude,
      storeLongitude: store.longitude,
      allowedRadiusM: store.allowed_radius_m,
    });

    if (!gpsCheck.ok) {
      return {
        ok: false,
        code: gpsCheck.code,
        message:
          gpsCheck.code === "OUT_OF_RADIUS" && gpsCheck.distanceM !== null
            ? `동시 퇴근 GPS 반경(${gpsCheck.allowedRadiusM}m)을 초과했습니다 (현재 약 ${gpsCheck.distanceM.toFixed(1)}m).`
            : "유효한 GPS 좌표가 아닙니다.",
      };
    }

    selfDistanceM = gpsCheck.distanceM;
  }

  const { data, error } = await admin.rpc("close_store", {
    p_actor_auth_user_id: session.authUserId,
    p_operation_id: input.operationId,
    p_attendance_confirmed: input.attendanceConfirmed,
    p_break_minutes_map: breakCheck.map,
    p_close_checklist_snapshot: input.checklist,
    p_closing_handover_memo: input.noHandoverIssue
      ? null
      : input.closingHandoverMemo,
    p_no_handover_issue: input.noHandoverIssue,
    p_clock_out_self: input.clockOutSelf,
    p_self_lat: input.selfGps?.latitude ?? null,
    p_self_lng: input.selfGps?.longitude ?? null,
    p_self_distance_m: selfDistanceM,
  });

  if (error || !data) {
    const mapped = mapOperationsRpcError(error?.message ?? "");
    return { ok: false, code: mapped.code, message: mapped.message };
  }

  const result = data as CloseStoreRpcResponse;
  const checkedCount = input.checklist.filter((c) => c.checked).length;

  after(async () => {
    await notifyDiscord(
      "OPERATIONS",
      buildStoreClosedPayload({
        businessDate: result.business_date,
        actorName: session.profile.name,
        actorRole: session.profile.role,
        closedAt: result.closed_at,
        checkedCount,
        totalManuals: input.checklist.length,
        handoverMemo: input.noHandoverIssue ? null : input.closingHandoverMemo,
        noHandoverIssue: input.noHandoverIssue,
        pendingSuppliesCount: result.pending_supplies_count,
        urgentSuppliesCount: result.urgent_supplies_count,
        selfClockedOut: result.self_clocked_out,
      }),
    );

    if (result.self_clocked_out && selfDistanceM !== null) {
      await notifyDiscord(
        "ATTENDANCE_SHIFT",
        buildAttendanceCheckPayload({
          action: "CLOCK_OUT",
          staffName: session.profile.name,
          role: session.profile.role,
          businessDate: result.business_date,
          recordedAt: result.closed_at,
          distanceM: selfDistanceM,
          note: "일일 마감 동시 퇴근 체크",
        }),
      );
    }
  });

  revalidatePath("/");
  revalidatePath("/operations");
  revalidatePath("/operations/close");
  revalidatePath("/payroll");
  revalidatePath("/admin");

  return {
    ok: true,
    businessDate: result.business_date,
    closedAt: result.closed_at,
    selfClockedOut: result.self_clocked_out,
  };
}
