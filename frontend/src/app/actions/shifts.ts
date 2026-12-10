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
  buildShiftRequestedPayload,
  buildShiftReviewedPayload,
  notifyDiscord,
} from "@/lib/discord/notify";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { formatKstTime } from "@/lib/time/format";

/** review_shift 반환값. 이름은 20261209000100 부터 내려온다. */
interface ReviewShiftRpcResponse {
  business_date?: string | null;
  target_name?: string | null;
  substitute_name?: string | null;
}

export type ShiftActionResult<T = Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; code?: string; message: string };

function mapShiftRpcError(raw: string): { code: string; message: string } {
  const upper = raw.toUpperCase();
  if (upper.includes("INACTIVE_PROFILE")) {
    return { code: "INACTIVE_PROFILE", message: "비활성화된 계정으로는 실행할 수 없습니다." };
  }
  if (upper.includes("FORBIDDEN_ROLE")) {
    return { code: "FORBIDDEN_ROLE", message: "이 작업을 실행할 권한이 없습니다." };
  }
  if (upper.includes("OPERATION_CLOSED")) {
    return {
      code: "OPERATION_CLOSED",
      message: "이미 마감 완료된 영업일의 근무 일정은 변경할 수 없습니다.",
    };
  }
  if (upper.includes("PAYROLL_LOCKED")) {
    return {
      code: "PAYROLL_LOCKED",
      message: "이미 급여가 확정된 월의 근무 일정은 변경할 수 없습니다.",
    };
  }
  if (upper.includes("SHIFT_ALREADY_ATTENDED")) {
    return {
      code: "SHIFT_ALREADY_ATTENDED",
      message: "이미 출근 기록이 있는 근무 일정은 삭제하거나 변경 요청할 수 없습니다.",
    };
  }
  if (upper.includes("SHIFT_HAS_ATTENDANCE")) {
    return {
      code: "SHIFT_HAS_ATTENDANCE",
      message:
        "이미 출근 기록이 있는 근무 일정은 삭제하거나 다른 직원에게 넘길 수 없습니다.",
    };
  }
  if (upper.includes("SHIFT_REQUEST_PENDING")) {
    return {
      code: "SHIFT_REQUEST_PENDING",
      message:
        "결재 대기 중인 대타·근무 변경 요청이 있어 담당자를 바꿀 수 없습니다. 요청을 먼저 승인하거나 반려해 주세요.",
    };
  }
  if (upper.includes("SHIFT_NOT_FOUND")) {
    // SHIFT_NOT_FOUND_OR_FORBIDDEN 도 여기서 함께 처리한다.
    return {
      code: "SHIFT_NOT_FOUND",
      message: "근무 일정을 찾을 수 없습니다. 새로고침 후 다시 확인해 주세요.",
    };
  }
  if (upper.includes("INVALID_SHIFT_PROFILE")) {
    return {
      code: "INVALID_SHIFT_PROFILE",
      message: "재직 중인 직원(사장 제외)만 근무 일정에 배정할 수 있습니다.",
    };
  }
  if (upper.includes("STAFF_NOT_FOUND_OR_INACTIVE")) {
    return {
      code: "STAFF_NOT_FOUND_OR_INACTIVE",
      message: "퇴사 처리된 직원의 변경 요청은 승인할 수 없습니다. 반려해 주세요.",
    };
  }
  if (upper.includes("INVALID_REVIEW_DECISION")) {
    return {
      code: "INVALID_REVIEW_DECISION",
      message: "승인 또는 반려만 선택할 수 있습니다.",
    };
  }
  if (upper.includes("SHIFT_ALREADY_ABSENT")) {
    return {
      code: "SHIFT_ALREADY_ABSENT",
      message: "이미 미근무 처리된 일정은 변경 요청할 수 없습니다.",
    };
  }
  if (upper.includes("SHIFT_IN_PAST")) {
    return {
      code: "SHIFT_IN_PAST",
      message: "지난 영업일의 근무 일정은 변경 요청할 수 없습니다.",
    };
  }
  if (upper.includes("SHIFT_REQUEST_ALREADY_PENDING")) {
    return {
      code: "SHIFT_REQUEST_ALREADY_PENDING",
      message: "이미 결재 대기 중인 변경 요청이 있습니다.",
    };
  }
  if (upper.includes("CANNOT_SUBSTITUTE_SELF")) {
    return {
      code: "CANNOT_SUBSTITUTE_SELF",
      message: "본인을 대타 담당자로 지정할 수 없습니다.",
    };
  }
  if (upper.includes("INVALID_SUBSTITUTE_PROFILE")) {
    return {
      code: "INVALID_SUBSTITUTE_PROFILE",
      message: "재직 중인 다른 직원(사장 제외)만 대타 담당자로 선택할 수 있습니다.",
    };
  }
  if (
    upper.includes("INVALID_TIME_RANGE") ||
    upper.includes("INVALID_SHIFT_TIME_RANGE")
  ) {
    return {
      code: "INVALID_TIME_RANGE",
      message: "퇴근 예정 시각은 출근 예정 시각보다 늦어야 합니다.",
    };
  }
  if (upper.includes("INCOMPLETE_TIME_CHANGE")) {
    return {
      code: "INCOMPLETE_TIME_CHANGE",
      message: "변경 희망 출근·퇴근 시각을 모두 입력해 주세요.",
    };
  }
  if (upper.includes("EMPTY_SHIFT_CHANGE_REQUEST")) {
    return {
      code: "EMPTY_SHIFT_CHANGE_REQUEST",
      message: "대타 직원 선택 또는 시간 변경 중 하나 이상을 입력해 주세요.",
    };
  }
  if (upper.includes("REQUEST_NOTE_TOO_LONG")) {
    return {
      code: "REQUEST_NOTE_TOO_LONG",
      message: "요청 사유는 240자 이내로 입력해 주세요.",
    };
  }
  if (upper.includes("SHIFT_NOT_PENDING")) {
    return {
      code: "SHIFT_NOT_PENDING",
      message: "이미 결재가 완료된 요청입니다.",
    };
  }
  // 접두 코드(SHIFT_ALREADY_EXISTS)보다 먼저 검사한다.
  if (upper.includes("SHIFT_ALREADY_EXISTS:SUBSTITUTE")) {
    return {
      code: "SUBSTITUTE_SHIFT_ALREADY_EXISTS",
      message:
        "대타 직원에게 같은 영업일 근무 일정이 이미 있어 승인할 수 없습니다. 반려하거나 대타 직원의 기존 일정을 먼저 정리해 주세요.",
    };
  }
  if (upper.includes("SHIFT_ALREADY_EXISTS") || upper.includes("23505")) {
    return {
      code: "SHIFT_ALREADY_EXISTS",
      message:
        "해당 직원은 이 영업일에 이미 근무 일정이 있습니다. 나눠 근무하는 날은 일정 한 건의 시간을 수정해 주세요.",
    };
  }
  return {
    code: "SHIFT_ERROR",
    message: "근무 일정 처리 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.",
  };
}

export async function createShiftAction(input: {
  profileId: string;
  businessDate: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
  isOpenShift: boolean;
}): Promise<ShiftActionResult<{ shiftId: string }>> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }
  if (session.profile.role !== "OWNER" && session.profile.role !== "MANAGER") {
    return { ok: false, message: "사장 또는 매니저만 근무 일정을 등록할 수 있습니다." };
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("create_shift", {
    p_actor_auth_user_id: session.authUserId,
    p_profile_id: input.profileId,
    p_business_date: input.businessDate,
    p_scheduled_start_at: input.scheduledStartAt,
    p_scheduled_end_at: input.scheduledEndAt,
    p_is_open_shift: input.isOpenShift,
  });

  if (error || !data) {
    const mapped = mapShiftRpcError(error?.message ?? "");
    return { ok: false, code: mapped.code, message: mapped.message };
  }

  revalidatePath("/");
  revalidatePath("/operations");
  revalidatePath("/shifts");

  return { ok: true, shiftId: (data as { shift_id: string }).shift_id };
}

export async function updateShiftAction(input: {
  shiftId: string;
  profileId: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
  isOpenShift: boolean;
}): Promise<ShiftActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }
  if (session.profile.role !== "OWNER" && session.profile.role !== "MANAGER") {
    return { ok: false, message: "사장 또는 매니저만 근무 일정을 수정할 수 있습니다." };
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin.rpc("update_shift", {
    p_actor_auth_user_id: session.authUserId,
    p_shift_id: input.shiftId,
    p_profile_id: input.profileId,
    p_scheduled_start_at: input.scheduledStartAt,
    p_scheduled_end_at: input.scheduledEndAt,
    p_is_open_shift: input.isOpenShift,
  });

  if (error) {
    const mapped = mapShiftRpcError(error.message);
    return { ok: false, code: mapped.code, message: mapped.message };
  }

  revalidatePath("/");
  revalidatePath("/operations");
  revalidatePath("/shifts");

  return { ok: true };
}

export async function deleteShiftAction(
  shiftId: string,
): Promise<ShiftActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }
  if (session.profile.role !== "OWNER" && session.profile.role !== "MANAGER") {
    return { ok: false, message: "사장 또는 매니저만 근무 일정을 삭제할 수 있습니다." };
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin.rpc("delete_shift", {
    p_actor_auth_user_id: session.authUserId,
    p_shift_id: shiftId,
  });

  if (error) {
    const mapped = mapShiftRpcError(error.message);
    return { ok: false, code: mapped.code, message: mapped.message };
  }

  revalidatePath("/");
  revalidatePath("/operations");
  revalidatePath("/shifts");

  return { ok: true };
}

export async function requestShiftChangeAction(input: {
  shiftId: string;
  requestedSubstituteId?: string | null;
  requestedStartAt?: string | null;
  requestedEndAt?: string | null;
  requestNote?: string | null;
}): Promise<ShiftActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }
  if (session.profile.role !== "CREW" && session.profile.role !== "MANAGER") {
    return { ok: false, message: "크루 또는 매니저만 대타·근무 변경을 요청할 수 있습니다." };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("request_shift_change", {
    p_shift_id: input.shiftId,
    p_requested_substitute_id: input.requestedSubstituteId ?? null,
    p_requested_start_at: input.requestedStartAt ?? null,
    p_requested_end_at: input.requestedEndAt ?? null,
    p_request_note: input.requestNote?.trim() || null,
  });

  if (error || !data) {
    const mapped = mapShiftRpcError(error?.message ?? "");
    return { ok: false, code: mapped.code, message: mapped.message };
  }

  const result = data as { business_date: string };
  const requestedTimeRange =
    input.requestedStartAt && input.requestedEndAt
      ? `${formatKstTime(input.requestedStartAt)} – ${formatKstTime(input.requestedEndAt)}`
      : null;

  // 대타 이름은 브라우저가 보낸 값을 쓰지 않는다. RPC 가 같은 매장·재직 직원으로 검증한
  // 대타 ID 로 서버가 직접 읽는다. (#33 M-12)
  // 세션 클라이언트는 요청 쿠키에 묶여 있으므로 응답 뒤(after)가 아니라 여기서 읽는다.
  // 조회는 예외를 던지지 않으므로 이미 끝난 저장을 실패로 만들지 않는다.
  const { storeId, name: requesterName, role: requesterRole } = session.profile;
  const substituteId = input.requestedSubstituteId ?? null;
  const substituteName = substituteId
    ? ((await lookupStoreProfileName(supabase, storeId, substituteId)) ??
      UNKNOWN_PROFILE_NAME)
    : null;

  after(() =>
    notifyDiscord(
      "ATTENDANCE_SHIFT",
      buildShiftRequestedPayload({
        businessDate: result.business_date,
        requesterName,
        requesterRole,
        substituteName,
        requestedTimeRange,
        note: input.requestNote?.trim() || null,
      }),
    ),
  );

  revalidatePath("/");
  revalidatePath("/shifts");

  return { ok: true };
}

export async function reviewShiftAction(input: {
  shiftId: string;
  decision: "APPROVED" | "REJECTED";
}): Promise<ShiftActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }
  if (session.profile.role !== "OWNER" && session.profile.role !== "MANAGER") {
    return { ok: false, message: "사장 또는 매니저만 대타·근무 변경을 결재할 수 있습니다." };
  }

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("review_shift", {
    p_actor_auth_user_id: session.authUserId,
    p_shift_id: input.shiftId,
    p_decision: input.decision,
  });

  if (error) {
    const mapped = mapShiftRpcError(error.message);
    return { ok: false, code: mapped.code, message: mapped.message };
  }

  // 영업일·요청자·대타 이름은 RPC 가 잠금 안에서 읽어 돌려준 값만 쓴다. (#33 M-12)
  // 이름을 돌려주지 않는 이전 DB 에서는 이름 자리를 비워 두고, 브라우저 값으로 대신하지 않는다.
  const result = (data ?? {}) as ReviewShiftRpcResponse;
  const businessDate = pickRpcText(result.business_date);

  if (businessDate) {
    after(() =>
      notifyDiscord(
        "ATTENDANCE_SHIFT",
        buildShiftReviewedPayload({
          businessDate,
          decision: input.decision,
          reviewerName: session.profile.name,
          reviewerRole: session.profile.role,
          targetName: pickRpcText(result.target_name) ?? UNKNOWN_PROFILE_NAME,
          substituteName: pickRpcText(result.substitute_name),
        }),
      ),
    );
  }

  revalidatePath("/");
  revalidatePath("/operations");
  revalidatePath("/shifts");

  return { ok: true };
}
