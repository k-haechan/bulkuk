import { after, NextResponse, type NextRequest } from "next/server";
import { resolveProfileByAuthUserId } from "@/lib/auth/session";
import {
  buildAttendanceCheckPayload,
  notifyDiscord,
} from "@/lib/discord/notify";
import { isValidCoordinates, verifyGpsWithinRadius } from "@/lib/gps/verify";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

interface VerifyGpsRequestBody {
  action?: unknown;
  latitude?: unknown;
  longitude?: unknown;
  /**
   * Sent by the client for the request contract (TRD 3.1) but not evaluated
   * here: a poor accuracy only prompts a re-measure on the client (PRD M1-F01),
   * and the server decides on the Haversine distance alone.
   */
  accuracy?: unknown;
}

/** `request.json()` resolves for any JSON value (`null`, arrays, strings…). */
function isJsonObject(value: unknown): value is VerifyGpsRequestBody {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function invalidPayloadResponse(): NextResponse {
  return NextResponse.json(
    {
      ok: false,
      code: "INVALID_PAYLOAD",
      message: "요청 형식이 올바르지 않습니다.",
    },
    { status: 400 },
  );
}

interface StoreGpsRow {
  latitude: number;
  longitude: number;
  allowed_radius_m: number;
}

interface RecordAttendanceRpcResponse {
  attendance_id: string;
  business_date: string;
  operation_id: string | null;
  action: "CLOCK_IN" | "CLOCK_OUT";
  recorded_at: string;
}

function mapAttendanceRpcError(rawMessage: string): {
  status: number;
  code: string;
  message: string;
  detail?: string;
} {
  const upper = rawMessage.toUpperCase();

  if (upper.includes("INACTIVE_PROFILE")) {
    return {
      status: 403,
      code: "INACTIVE_PROFILE",
      message: "비활성화된 계정으로는 출퇴근 체크를 할 수 없습니다.",
    };
  }

  const prevMatch = /PREV_OPERATION_UNCLOSED:(\d{4}-\d{2}-\d{2})/i.exec(
    rawMessage,
  );
  if (prevMatch || upper.includes("PREV_OPERATION_UNCLOSED")) {
    const prevDate = prevMatch?.[1];
    return {
      status: 409,
      code: "PREV_OPERATION_UNCLOSED",
      detail: prevDate,
      message: prevDate
        ? `이전 영업일(${prevDate}) 마감이 완료되지 않아 새 출근 체크를 할 수 없습니다.`
        : "이전 영업일 마감을 먼저 완료해 주세요.",
    };
  }

  const closedMatch = /OPERATION_CLOSED:(\d{4}-\d{2}-\d{2})/i.exec(rawMessage);
  if (closedMatch || upper.includes("OPERATION_CLOSED")) {
    return {
      status: 409,
      code: "OPERATION_CLOSED",
      detail: closedMatch?.[1],
      message: "이미 마감 완료된 영업일에는 새로 출근 체크할 수 없습니다.",
    };
  }

  if (upper.includes("ALREADY_CLOCKED_IN")) {
    return {
      status: 409,
      code: "ALREADY_CLOCKED_IN",
      message: "이미 출근 체크가 완료되어 있습니다.",
    };
  }

  if (upper.includes("NOT_CLOCKED_IN")) {
    return {
      status: 409,
      code: "NOT_CLOCKED_IN",
      message: "진행 중인 출근 기록이 없어 퇴근 체크를 할 수 없습니다.",
    };
  }

  if (upper.includes("PAYROLL_LOCKED")) {
    return {
      status: 409,
      code: "PAYROLL_LOCKED",
      message: "이미 급여가 확정된 월의 기록은 변경할 수 없습니다.",
    };
  }

  if (upper.includes("INVALID_CLOCK_OUT_TIME")) {
    return {
      status: 409,
      code: "INVALID_CLOCK_OUT_TIME",
      message: "퇴근 시각이 출근 시각보다 빠를 수 없습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  return {
    status: 500,
    code: "ATTENDANCE_RECORD_FAILED",
    message: "출퇴근 체크 저장 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.",
  };
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return NextResponse.json(
      {
        ok: false,
        code: "UNAUTHENTICATED",
        message: "로그인이 필요합니다.",
      },
      { status: 401 },
    );
  }

  const lookup = await resolveProfileByAuthUserId(user.id);
  if (!lookup.ok) {
    return NextResponse.json(
      {
        ok: false,
        code: "PROFILE_LOOKUP_FAILED",
        message: lookup.message,
      },
      { status: 503 },
    );
  }

  if (!lookup.data || !lookup.data.profile.isActive) {
    return NextResponse.json(
      {
        ok: false,
        code: "INACTIVE_PROFILE",
        message: "재직 중인 매장 계정이 아닙니다.",
      },
      { status: 403 },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return invalidPayloadResponse();
  }
  if (!isJsonObject(body)) {
    return invalidPayloadResponse();
  }

  const action = body.action;
  if (action !== "CLOCK_IN" && action !== "CLOCK_OUT") {
    return NextResponse.json(
      {
        ok: false,
        code: "INVALID_ACTION",
        message: "올바른 출퇴근 체크 동작을 선택해 주세요.",
      },
      { status: 400 },
    );
  }

  if (!isValidCoordinates(body.latitude, body.longitude)) {
    return NextResponse.json(
      {
        ok: false,
        code: "INVALID_COORDINATES",
        message: "유효한 GPS 위치 좌표가 필요합니다.",
      },
      { status: 400 },
    );
  }

  const latitude = body.latitude as number;
  const longitude = body.longitude as number;

  const admin = createSupabaseAdminClient();
  const { data: store, error: storeError } = await admin
    .from("stores")
    .select("latitude, longitude, allowed_radius_m")
    .eq("id", lookup.data.profile.storeId)
    .maybeSingle<StoreGpsRow>();

  if (storeError || !store) {
    return NextResponse.json(
      {
        ok: false,
        code: "STORE_NOT_FOUND",
        message: "매장 위치 정보를 확인하지 못했습니다.",
      },
      { status: 503 },
    );
  }

  const gpsCheck = verifyGpsWithinRadius({
    userLatitude: latitude,
    userLongitude: longitude,
    storeLatitude: store.latitude,
    storeLongitude: store.longitude,
    allowedRadiusM: store.allowed_radius_m,
  });

  if (!gpsCheck.ok) {
    return NextResponse.json(
      {
        ok: false,
        code: gpsCheck.code,
        distance_m: gpsCheck.distanceM,
        allowed_radius_m: gpsCheck.allowedRadiusM,
        message:
          gpsCheck.code === "OUT_OF_RADIUS" && gpsCheck.distanceM !== null
            ? `허용 반경(${gpsCheck.allowedRadiusM}m)을 초과했습니다. 현재 매장과의 거리는 약 ${gpsCheck.distanceM.toFixed(1)}m입니다.`
            : "유효한 GPS 좌표가 아닙니다.",
      },
      { status: gpsCheck.code === "OUT_OF_RADIUS" ? 403 : 400 },
    );
  }

  const { data: rpcData, error: rpcError } = await admin.rpc(
    "record_attendance",
    {
      p_actor_auth_user_id: user.id,
      p_action: action,
      p_lat: latitude,
      p_lng: longitude,
      p_distance_m: gpsCheck.distanceM,
    },
  );

  if (rpcError || !rpcData) {
    const mapped = mapAttendanceRpcError(rpcError?.message ?? "");
    return NextResponse.json(
      {
        ok: false,
        code: mapped.code,
        detail: mapped.detail,
        message: mapped.message,
      },
      { status: mapped.status },
    );
  }

  const record = rpcData as RecordAttendanceRpcResponse;
  const profile = lookup.data.profile;

  after(() =>
    notifyDiscord(
      "ATTENDANCE_SHIFT",
      buildAttendanceCheckPayload({
        action: record.action,
        staffName: profile.name,
        role: profile.role,
        businessDate: record.business_date,
        recordedAt: record.recorded_at,
        distanceM: gpsCheck.distanceM,
      }),
    ),
  );

  return NextResponse.json(
    {
      ok: true,
      attendance_id: record.attendance_id,
      business_date: record.business_date,
      operation_id: record.operation_id,
      action: record.action,
      recorded_at: record.recorded_at,
      distance_m: gpsCheck.distanceM,
      allowed_radius_m: gpsCheck.allowedRadiusM,
    },
    { status: 200 },
  );
}
