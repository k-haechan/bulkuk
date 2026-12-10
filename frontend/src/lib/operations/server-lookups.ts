import "server-only";

import type { StaffBreakDefault } from "@/lib/operations/break-minutes";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PayType } from "@/types/auth";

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
