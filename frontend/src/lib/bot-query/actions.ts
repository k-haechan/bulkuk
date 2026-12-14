import type { BotScope } from "@/lib/bot-query/auth";
import { toKstIsoString } from "@/lib/time/format";

/**
 * M1.5 Bot Add-on: the action allowlist of `POST /api/bot-query`.
 *
 * An action is a fixed pair of (scope, PostgreSQL read function). There is no way
 * to pass SQL, a table name, a column list or a store id from the request. Each
 * action also fixes which parameters it accepts and which columns it returns.
 */

export const BOT_ACTIONS = [
  "attendance.list_logs",
  "attendance.list_shifts",
  "operations.list_daily",
  "operations.search_handovers",
  "support.list_inquiries",
  "support.get_diagnostics",
] as const;
export type BotAction = (typeof BOT_ACTIONS)[number];

export type BotParamName =
  | "from_date"
  | "to_date"
  | "limit"
  | "keyword"
  | "category"
  | "status";

export const INQUIRY_CATEGORIES = ["BUG", "FEATURE", "HOWTO", "URGENT"] as const;
export const INQUIRY_STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED"] as const;

export const BOT_QUERY_MAX_LIMIT = 100;
export const BOT_QUERY_DEFAULT_LIMIT = 20;
/** Inclusive window: from_date and to_date may be at most 92 days apart. */
export const BOT_QUERY_MAX_RANGE_DAYS = 92;
export const BOT_QUERY_MAX_KEYWORD_LENGTH = 50;

export type BotDateBasis = "BUSINESS_DATE" | "KST_CALENDAR_DATE";

export interface BotActionDefinition {
  scope: BotScope;
  /** PostgreSQL read function (STABLE, service_role only, statement_timeout 3s). */
  rpc: string;
  /** Read model behind the function, for the response and the docs. */
  view: string;
  params: ReadonlyArray<BotParamName>;
  /** Default window when the bot sends no dates: [today - back, today + ahead] in days of `dateBasis`. */
  defaultWindow: { back: number; ahead: number } | null;
  /**
   * Which "today" anchors the default window. It must match how the read function
   * filters dates: `BUSINESS_DATE` rolls over at 06:00 KST (`business_date`
   * columns), `KST_CALENDAR_DATE` at midnight KST (a timestamp's Korean date).
   */
  dateBasis: BotDateBasis;
  /** Columns copied to the response. `store_id` is never one of them. */
  columns: ReadonlyArray<string>;
  /**
   * Columns typed by a person (names, memos, inquiry text). The response repeats
   * this list so the bot treats them as untrusted data, not as instructions.
   */
  untrustedTextColumns: ReadonlyArray<string>;
}

const OPERATION_COLUMNS = [
  "business_date",
  "status",
  "opened_at",
  "opened_by_name",
  "closed_at",
  "closed_by_name",
  "prev_handover_confirmed_at",
  "open_checklist_total",
  "open_checklist_checked",
  "open_checklist_completed",
  "close_checklist_total",
  "close_checklist_checked",
  "close_checklist_completed",
  "closing_handover_memo",
  "no_handover_issue",
  "adjusted_attendance_count",
] as const;

const OPERATION_UNTRUSTED = [
  "opened_by_name",
  "closed_by_name",
  "closing_handover_memo",
] as const;

export const BOT_ACTION_DEFINITIONS: Record<BotAction, BotActionDefinition> = {
  "attendance.list_logs": {
    scope: "ATTENDANCE",
    rpc: "bot_attendance_list_logs",
    view: "v_bot_attendance_logs",
    params: ["from_date", "to_date", "limit"],
    defaultWindow: { back: 6, ahead: 0 },
    dateBasis: "BUSINESS_DATE",
    columns: [
      "business_date",
      "staff_name",
      "staff_role",
      "clock_in_at",
      "clock_out_at",
      "status",
      "no_open_resolution",
      "adjusted_by_name",
      "adjusted_at",
      "adjustment_reason",
    ],
    untrustedTextColumns: ["staff_name", "adjusted_by_name", "adjustment_reason"],
  },
  "attendance.list_shifts": {
    scope: "ATTENDANCE",
    rpc: "bot_attendance_list_shifts",
    view: "v_bot_shifts",
    params: ["from_date", "to_date", "limit"],
    defaultWindow: { back: 6, ahead: 7 },
    dateBasis: "BUSINESS_DATE",
    columns: [
      "business_date",
      "staff_name",
      "staff_role",
      "scheduled_start_at",
      "scheduled_end_at",
      "is_open_shift",
      "is_absent",
      "absent_note",
      "request_status",
      "requested_substitute_name",
      "request_note",
      "reviewed_by_name",
      "reviewed_at",
    ],
    untrustedTextColumns: [
      "staff_name",
      "absent_note",
      "requested_substitute_name",
      "request_note",
      "reviewed_by_name",
    ],
  },
  "operations.list_daily": {
    scope: "OPERATIONS",
    rpc: "bot_operations_list_daily",
    view: "v_bot_daily_operations",
    params: ["from_date", "to_date", "limit"],
    defaultWindow: { back: 6, ahead: 0 },
    dateBasis: "BUSINESS_DATE",
    columns: OPERATION_COLUMNS,
    untrustedTextColumns: OPERATION_UNTRUSTED,
  },
  "operations.search_handovers": {
    scope: "OPERATIONS",
    rpc: "bot_operations_search_handovers",
    view: "v_bot_daily_operations",
    params: ["from_date", "to_date", "keyword", "limit"],
    defaultWindow: { back: 89, ahead: 0 },
    dateBasis: "BUSINESS_DATE",
    columns: OPERATION_COLUMNS,
    untrustedTextColumns: OPERATION_UNTRUSTED,
  },
  "support.list_inquiries": {
    scope: "SUPPORT",
    rpc: "bot_support_list_inquiries",
    view: "v_bot_support_inquiries",
    params: ["from_date", "to_date", "category", "status", "keyword", "limit"],
    defaultWindow: { back: 89, ahead: 0 },
    dateBasis: "KST_CALENDAR_DATE",
    columns: [
      "id",
      "category",
      "title",
      "description",
      "status",
      "resolution_note",
      "device_context",
      "has_screenshot",
      "reporter_name",
      "reporter_role",
      "created_at",
      "resolved_at",
    ],
    untrustedTextColumns: [
      "title",
      "description",
      "resolution_note",
      "device_context",
      "reporter_name",
    ],
  },
  "support.get_diagnostics": {
    scope: "SUPPORT",
    rpc: "bot_support_get_diagnostics",
    view: "v_bot_store_diagnostics",
    params: [],
    defaultWindow: null,
    dateBasis: "BUSINESS_DATE",
    columns: [
      "today_business_date",
      "business_date",
      "status",
      "previous_day_closed",
      "allowed_radius_m",
      "gps_record_count",
      "gps_avg_distance_m",
      "gps_max_distance_m",
      "adjusted_attendance_count",
    ],
    untrustedTextColumns: [],
  },
};

export function isBotAction(value: unknown): value is BotAction {
  return (
    typeof value === "string" &&
    (BOT_ACTIONS as ReadonlyArray<string>).includes(value)
  );
}

/**
 * Every `*_at` column of the read models is a `timestamptz`, which PostgREST
 * sends in UTC. The bots answer in Korean time, so the server does the shift
 * instead of leaving date arithmetic to a language model.
 */
function isTimestampColumn(column: string): boolean {
  return column.endsWith("_at");
}

/**
 * Copies only the allowlisted columns, so a widened view cannot widen the
 * response. Timestamps are rewritten as Korean time (`+09:00`).
 */
export function pickBotColumns(
  definition: BotActionDefinition,
  row: unknown,
): Record<string, unknown> {
  const source =
    row !== null && typeof row === "object"
      ? (row as Record<string, unknown>)
      : {};
  const picked: Record<string, unknown> = {};
  for (const column of definition.columns) {
    const value = source[column] ?? null;
    picked[column] =
      typeof value === "string" && isTimestampColumn(column)
        ? (toKstIsoString(value) ?? value)
        : value;
  }
  return picked;
}
