"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getAuthSessionState } from "@/lib/auth/session";
import {
  buildShiftRequestedPayload,
  buildShiftReviewedPayload,
  notifyDiscord,
} from "@/lib/discord/notify";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { formatKstTime } from "@/lib/time/format";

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
  if (upper.includes("INVALID_TIME_RANGE")) {
    return {
      code: "INVALID_TIME_RANGE",
      message: "퇴근 예정 시각은 출근 예정 시각보다 늦어야 합니다.",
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
  if (upper.includes("SHIFT_ALREADY_EXISTS") || upper.includes("23505")) {
    return {
      code: "SHIFT_ALREADY_EXISTS",
      message: "해당 영업일에 이미 배정된 근무 일정이 있습니다.",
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
  requestedSubstituteName?: string | null;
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

  after(() =>
    notifyDiscord(
      "ATTENDANCE_SHIFT",
      buildShiftRequestedPayload({
        businessDate: result.business_date,
        requesterName: session.profile.name,
        requesterRole: session.profile.role,
        substituteName: input.requestedSubstituteName ?? null,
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
  businessDate: string;
  targetName: string;
  substituteName?: string | null;
}): Promise<ShiftActionResult> {
  const session = await getAuthSessionState();
  if (session.status !== "active") {
    return { ok: false, message: "로그인이 필요합니다." };
  }
  if (session.profile.role !== "OWNER" && session.profile.role !== "MANAGER") {
    return { ok: false, message: "사장 또는 매니저만 대타·근무 변경을 결재할 수 있습니다." };
  }

  const admin = createSupabaseAdminClient();
  const { error } = await admin.rpc("review_shift", {
    p_actor_auth_user_id: session.authUserId,
    p_shift_id: input.shiftId,
    p_decision: input.decision,
  });

  if (error) {
    const mapped = mapShiftRpcError(error.message);
    return { ok: false, code: mapped.code, message: mapped.message };
  }

  after(() =>
    notifyDiscord(
      "ATTENDANCE_SHIFT",
      buildShiftReviewedPayload({
        businessDate: input.businessDate,
        decision: input.decision,
        reviewerName: session.profile.name,
        reviewerRole: session.profile.role,
        targetName: input.targetName,
        substituteName: input.substituteName ?? null,
      }),
    ),
  );

  revalidatePath("/");
  revalidatePath("/operations");
  revalidatePath("/shifts");

  return { ok: true };
}
