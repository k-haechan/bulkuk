import "server-only";

import type { StaffBreakDefault } from "@/lib/operations/break-minutes";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PayType, UserRole } from "@/types/auth";

/**
 * Server-only read lookups for data the RLS session cannot see for every role
 * (GitHub Issue #33 · H-1 / H-2). The SQL functions fix the returned columns, so
 * a MANAGER never receives another employee's pay amount and a CREW never
 * receives the closing memo or checklist.
 *
 * If the lookup itself fails (function not deployed yet, admin key missing) the
 * loader falls back to the previous RLS session query, so no role sees less
 * than it did before.
 */

export type SessionSupabaseClient = Awaited<
  ReturnType<typeof createSupabaseServerClient>
>;

export interface StoreOperationState {
  id: string;
  businessDate: string;
  status: "OPENED" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
}

/**
 * `ok: false`: neither the server-only lookup nor the RLS session query could read the states.
 * `source: "session"`: the RLS fallback answered, so a CREW gets no CLOSED days — a missing
 * business day then does not prove the store never opened (GitHub Issue #74).
 */
export type StoreOperationStatesResult =
  | { ok: true; source: "lookup" | "session"; states: StoreOperationState[] }
  | { ok: false };

interface StoreOperationStateRow {
  id: string;
  business_date: string;
  status: "OPENED" | "CLOSED";
  opened_at: string;
  closed_at: string | null;
}

interface StaffBreakDefaultRow {
  profile_id: string;
  effective_from: string;
  pay_type: PayType;
  default_break_minutes: number;
}

const OPERATION_STATE_COLUMNS =
  "id, business_date, status, opened_at, closed_at";
const BREAK_DEFAULT_COLUMNS =
  "profile_id, effective_from, pay_type, default_break_minutes";

async function callServerLookup<T>(
  fn: string,
  args: Record<string, string>,
): Promise<T[] | null> {
  try {
    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.rpc(fn, args);
    if (error || !Array.isArray(data)) {
      console.error(
        `[server-lookups] ${fn} failed; falling back to the RLS session query.`,
        error?.message ?? "unexpected response shape",
      );
      return null;
    }
    return data as T[];
  } catch (error: unknown) {
    console.error(
      `[server-lookups] ${fn} threw; falling back to the RLS session query.`,
      error instanceof Error ? error.message : "unknown error",
    );
    return null;
  }
}

function toOperationState(row: StoreOperationStateRow): StoreOperationState {
  return {
    id: row.id,
    businessDate: row.business_date,
    status: row.status,
    openedAt: row.opened_at,
    closedAt: row.closed_at,
  };
}

function toBreakDefault(row: StaffBreakDefaultRow): StaffBreakDefault {
  return {
    profileId: row.profile_id,
    effectiveFrom: row.effective_from,
    payType: row.pay_type,
    defaultBreakMinutes: row.default_break_minutes,
  };
}

interface LoadStoreOperationStatesParams {
  sessionClient: SessionSupabaseClient;
  actorAuthUserId: string;
  storeId: string;
  /** Inclusive business date range (YYYY-MM-DD). */
  from: string;
  to: string;
}

/**
 * Operation states of the actor's store: every business day in the range plus
 * the currently OPENED one regardless of the range (at most one per store).
 */
export async function loadStoreOperationStates({
  sessionClient,
  actorAuthUserId,
  storeId,
  from,
  to,
}: LoadStoreOperationStatesParams): Promise<StoreOperationStatesResult> {
  const rows = await callServerLookup<StoreOperationStateRow>(
    "get_store_operation_states",
    { p_actor_auth_user_id: actorAuthUserId, p_from: from, p_to: to },
  );
  if (rows) {
    return { ok: true, source: "lookup", states: rows.map(toOperationState) };
  }

  const { data, error } = await sessionClient
    .from("daily_operations")
    .select(OPERATION_STATE_COLUMNS)
    .eq("store_id", storeId)
    .or(
      `and(business_date.gte.${from},business_date.lte.${to}),status.eq.OPENED`,
    )
    .order("business_date", { ascending: true });

  if (error || !data) return { ok: false };
  return {
    ok: true,
    source: "session",
    states: (data as StoreOperationStateRow[]).map(toOperationState),
  };
}

interface LoadStaffBreakDefaultsParams {
  sessionClient: SessionSupabaseClient;
  actorAuthUserId: string;
  storeId: string;
}

/** Pay form and default break per staff member, for OWNER / MANAGER screens. */
export async function loadStaffBreakDefaults({
  sessionClient,
  actorAuthUserId,
  storeId,
}: LoadStaffBreakDefaultsParams): Promise<StaffBreakDefault[]> {
  const rows = await callServerLookup<StaffBreakDefaultRow>(
    "get_staff_break_defaults",
    { p_actor_auth_user_id: actorAuthUserId },
  );
  if (rows) return rows.map(toBreakDefault);

  const { data, error } = await sessionClient
    .from("employee_pay_terms")
    .select(BREAK_DEFAULT_COLUMNS)
    .eq("store_id", storeId)
    .order("effective_from", { ascending: false });

  if (error || !data) return [];
  return (data as StaffBreakDefaultRow[]).map(toBreakDefault);
}

/**
 * `ok: false`: 확정 월을 읽지 못했다. 빈 목록(확정한 달 없음)과 다르므로, 호출한 화면은
 * 잠금 여부를 모르는 상태로 다뤄야 한다.
 */
export type ConfirmedPayrollMonthsResult =
  | { ok: true; months: string[] }
  | { ok: false };

interface LoadConfirmedPayrollMonthsParams {
  sessionClient: SessionSupabaseClient;
  actorAuthUserId: string;
  storeId: string;
  role: UserRole;
}

/**
 * 급여를 확정한 달(`YYYY-MM`) 목록. 사장·매니저 화면의 `급여 확정 잠금` 표시에 쓴다
 * (GitHub Issue #64 · ADR-0027).
 *
 * `payroll_runs` 의 RLS 는 사장 전용이라 매니저 세션이 직접 읽으면 오류 없이 0행이 돌아온다.
 * 그래서 서버 전용 조회가 실패했을 때 세션 조회로 대체하는 것은 사장뿐이다. 매니저는
 * 대체하지 않고 실패로 돌려준다. 크루 화면은 이 값을 쓰지 않으므로 조회하지 않는다.
 */
export async function loadConfirmedPayrollMonths({
  sessionClient,
  actorAuthUserId,
  storeId,
  role,
}: LoadConfirmedPayrollMonthsParams): Promise<ConfirmedPayrollMonthsResult> {
  if (role !== "OWNER" && role !== "MANAGER") return { ok: true, months: [] };

  const rows = await callServerLookup<{ year_month: unknown }>(
    "get_confirmed_payroll_months",
    { p_actor_auth_user_id: actorAuthUserId },
  );
  if (rows) {
    const months: string[] = [];
    for (const row of rows) {
      if (typeof row?.year_month !== "string") return { ok: false };
      months.push(row.year_month);
    }
    return { ok: true, months };
  }

  if (role !== "OWNER") return { ok: false };

  const { data, error } = await sessionClient
    .from("payroll_runs")
    .select("year_month")
    .eq("store_id", storeId);
  if (error || !data) return { ok: false };
  return {
    ok: true,
    months: (data as { year_month: string }[]).map((r) => r.year_month),
  };
}
