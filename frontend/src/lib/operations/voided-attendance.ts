import type { createSupabaseServerClient } from "@/lib/supabase/server";
import type { UserRole } from "@/types/auth";

/**
 * 오픈 없는 날 미근무(VOID)로 확인한 근태 목록을 읽는다 (GitHub Issue #64, ADR-0021).
 *
 * 복구할 수 있는 기록이 기간이나 건수 제한에 가려지지 않도록 전체를 30건씩 나눠 읽는다.
 * 사장·매니저 세션에서만 조회하고, 조회가 실패하면 빈 목록이 아니라 실패로 돌려준다.
 */

type SessionSupabaseClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

export const VOIDED_ATTENDANCE_PAGE_SIZE = 30;

/** `attendance_logs`에서 복구 목록이 읽는 열. 좌표·거리는 읽지 않는다. */
const VOIDED_ATTENDANCE_COLUMNS =
  "id, profile_id, business_date, clock_in_at, clock_out_at, break_minutes, adjusted_by, adjustment_reason";

export interface VoidedAttendanceRow {
  id: string;
  profile_id: string;
  business_date: string;
  clock_in_at: string | null;
  clock_out_at: string | null;
  break_minutes: number | null;
  adjusted_by: string | null;
  adjustment_reason: string | null;
}

export type VoidedAttendancePageResult =
  | {
      ok: true;
      rows: VoidedAttendanceRow[];
      /** 전체 건수(모든 페이지). */
      total: number;
      /** 실제로 읽은 페이지. 요청한 페이지가 끝을 넘으면 마지막 페이지다. */
      page: number;
      pageCount: number;
    }
  | { ok: false };

/** 주소의 `voidPage` 값을 1 이상의 정수로 바꾼다. 읽을 수 없으면 1. */
export function parseVoidedPage(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (!value || !/^\d{1,6}$/.test(value)) return 1;
  return Math.max(1, Number(value));
}

interface LoadVoidedAttendancePageParams {
  client: SessionSupabaseClient;
  role: UserRole;
  storeId: string;
  /** 서버가 계산한 오늘 영업일. 이보다 앞선 영업일만 읽는다. */
  todayBusinessDate: string;
  /** 목록에서 뺄 프로필(사장). 사장 근태는 급여 대상이 아니라 확인·복구 대상이 아니다. */
  excludedProfileIds: readonly string[];
  /**
   * 목록을 그리는 데 함께 쓰는 조회(매장 프로필, 급여 확정 월)가 모두 성공했는지.
   * 실패했으면 사장 제외와 급여 확정 잠금 표시를 믿을 수 없으므로 읽지 않고 실패로 돌려준다.
   */
  dependenciesLoaded: boolean;
  page: number;
}

export async function loadVoidedAttendancePage(
  params: LoadVoidedAttendancePageParams,
): Promise<VoidedAttendancePageResult> {
  const { client, role, storeId, todayBusinessDate, excludedProfileIds } = params;

  // 크루 세션에서는 쿼리를 만들지 않는다. RLS 도 크루에게 다른 직원의 근태를 주지 않는다.
  if (role !== "OWNER" && role !== "MANAGER") {
    return { ok: true, rows: [], total: 0, page: 1, pageCount: 0 };
  }
  if (!params.dependenciesLoaded) return { ok: false };

  async function fetchPage(page: number) {
    const from = (page - 1) * VOIDED_ATTENDANCE_PAGE_SIZE;
    let query = client
      .from("attendance_logs")
      .select(VOIDED_ATTENDANCE_COLUMNS, { count: "exact" })
      .eq("store_id", storeId)
      .is("operation_id", null)
      .eq("no_open_resolution", "VOID")
      .lt("business_date", todayBusinessDate);
    if (excludedProfileIds.length > 0) {
      query = query.not("profile_id", "in", `(${excludedProfileIds.join(",")})`);
    }
    // 같은 영업일의 행 순서가 요청마다 바뀌면 페이지 경계에서 행이 빠지거나 겹친다.
    const { data, error, count } = await query
      .order("business_date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + VOIDED_ATTENDANCE_PAGE_SIZE - 1);
    return {
      rows: error || !data ? null : (data as VoidedAttendanceRow[]),
      count: typeof count === "number" ? count : null,
    };
  }

  let page = Number.isInteger(params.page) && params.page > 0 ? params.page : 1;
  let result = await fetchPage(page);

  // 끝을 넘은 페이지(마지막 페이지의 기록을 모두 복구한 뒤 같은 주소를 다시 읽은 경우 등)는
  // 빈 결과나 범위 오류로 돌아온다. 한 번만 앞쪽 페이지로 다시 읽는다.
  if (page > 1 && (result.rows === null || result.rows.length === 0)) {
    page =
      result.rows !== null && result.count !== null
        ? Math.max(
            1,
            Math.min(page - 1, Math.ceil(result.count / VOIDED_ATTENDANCE_PAGE_SIZE)),
          )
        : 1;
    result = await fetchPage(page);
  }

  if (result.rows === null) return { ok: false };

  const total =
    result.count ??
    (page - 1) * VOIDED_ATTENDANCE_PAGE_SIZE + result.rows.length;
  return {
    ok: true,
    rows: result.rows,
    total,
    page,
    pageCount: Math.ceil(total / VOIDED_ATTENDANCE_PAGE_SIZE),
  };
}
