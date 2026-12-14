import { NextResponse } from "next/server";
import {
  BOT_ACTION_DEFINITIONS,
  isBotAction,
  pickBotColumns,
} from "@/lib/bot-query/actions";
import { readBotQueryConfig, resolveBotScope } from "@/lib/bot-query/auth";
import { parseBotParams } from "@/lib/bot-query/params";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  getKstBusinessDate,
  getKstCalendarDate,
} from "@/lib/time/business-date";

/**
 * M1.5 Bot Add-on: read-only query API for the resident Discord bots
 * (GitHub Issue #17 · ADR-0005 · ADR-0025).
 *
 *   X-Bot-Query-Token  →  scope  →  allowlisted action  →  one fixed read function
 *
 * The request can choose an action and a few validated filters. It cannot choose
 * a store, a table, a column or any SQL. The read functions are STABLE (no
 * writes) and carry `statement_timeout = 3s`.
 */

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4096;
/** Network guard on top of the 3s database limit. */
const RPC_ABORT_MS = 5000;
const POSTGRES_QUERY_CANCELED = "57014";

type ErrorCode =
  | "BOT_QUERY_NOT_CONFIGURED"
  | "UNAUTHORIZED"
  | "PAYLOAD_TOO_LARGE"
  | "INVALID_JSON"
  | "INVALID_REQUEST"
  | "FORBIDDEN_ACTION"
  | "INVALID_PARAMS"
  | "QUERY_TIMEOUT"
  | "QUERY_FAILED";

const NO_STORE = { "Cache-Control": "no-store" };

function errorResponse(
  status: number,
  code: ErrorCode,
  extra?: Record<string, string>,
): NextResponse {
  return NextResponse.json(
    { ok: false, code, ...extra },
    { status, headers: NO_STORE },
  );
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

const BODY_TOO_LARGE = Symbol("BODY_TOO_LARGE");
const BODY_UNREADABLE = Symbol("BODY_UNREADABLE");

/** Reads the request body as UTF-8 text without ever buffering more than `maxBytes` (+ one chunk). */
async function readBodyWithinLimit(
  request: Request,
  maxBytes: number,
): Promise<string | typeof BODY_TOO_LARGE | typeof BODY_UNREADABLE> {
  if (!request.body) return "";

  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => {});
        return BODY_TOO_LARGE;
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } catch {
    return BODY_UNREADABLE;
  }
}

export async function POST(request: Request): Promise<NextResponse> {
  const config = readBotQueryConfig();
  if (!config.ok) {
    // The reason names a setting, never a value.
    console.error(`[bot-query] disabled: ${config.reason}`);
    return errorResponse(503, "BOT_QUERY_NOT_CONFIGURED");
  }

  const scope = resolveBotScope(
    request.headers.get("x-bot-query-token"),
    config.tokens,
  );
  if (!scope) {
    return errorResponse(401, "UNAUTHORIZED");
  }

  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return errorResponse(413, "PAYLOAD_TOO_LARGE");
  }

  // Content-Length can be absent (chunked) or wrong, so the bytes are counted
  // while reading and the read stops as soon as the limit is passed.
  const rawBody = await readBodyWithinLimit(request, MAX_BODY_BYTES);
  if (rawBody === BODY_TOO_LARGE) {
    return errorResponse(413, "PAYLOAD_TOO_LARGE");
  }
  if (rawBody === BODY_UNREADABLE) {
    return errorResponse(400, "INVALID_JSON");
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return errorResponse(400, "INVALID_JSON");
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return errorResponse(400, "INVALID_REQUEST");
  }

  const { action, params, ...rest } = body as Record<string, unknown>;
  if (Object.keys(rest).length > 0 || typeof action !== "string") {
    return errorResponse(400, "INVALID_REQUEST");
  }

  // An unknown action and another bot's action get the same answer.
  if (!isBotAction(action) || BOT_ACTION_DEFINITIONS[action].scope !== scope) {
    return errorResponse(403, "FORBIDDEN_ACTION");
  }
  const definition = BOT_ACTION_DEFINITIONS[action];

  // The default window is anchored on the same "today" the read function filters by.
  const today =
    definition.dateBasis === "KST_CALENDAR_DATE"
      ? getKstCalendarDate()
      : getKstBusinessDate();
  const parsed = parseBotParams(definition, params, today);
  if (!parsed.ok) {
    return errorResponse(400, "INVALID_PARAMS", {
      field: parsed.field.slice(0, 40),
    });
  }

  // Ask for one row more than the bot's limit, so the response can say whether
  // rows were cut off instead of leaving the bot to guess from the count.
  const limit = typeof parsed.applied.limit === "number" ? parsed.applied.limit : null;
  const rpcArgs =
    limit === null ? parsed.rpcArgs : { ...parsed.rpcArgs, p_limit: limit + 1 };

  let rows: unknown;
  try {
    const supabase = createSupabaseAdminClient();
    const { data, error } = await supabase
      .rpc(definition.rpc, { p_store_id: config.storeId, ...rpcArgs })
      .abortSignal(AbortSignal.timeout(RPC_ABORT_MS));

    if (error) {
      if (error.code === POSTGRES_QUERY_CANCELED || /abort|timeout/i.test(error.message)) {
        console.error(`[bot-query] ${action} timed out.`);
        return errorResponse(504, "QUERY_TIMEOUT");
      }
      console.error(`[bot-query] ${action} failed: ${error.code ?? "unknown"}`);
      return errorResponse(502, "QUERY_FAILED");
    }
    rows = data;
  } catch (error: unknown) {
    if (isAbortError(error)) {
      console.error(`[bot-query] ${action} timed out.`);
      return errorResponse(504, "QUERY_TIMEOUT");
    }
    console.error(`[bot-query] ${action} threw.`);
    return errorResponse(502, "QUERY_FAILED");
  }

  if (!Array.isArray(rows)) {
    console.error(`[bot-query] ${action} returned an unexpected shape.`);
    return errorResponse(502, "QUERY_FAILED");
  }

  const hasMore = limit !== null && rows.length > limit;
  const picked = (hasMore ? rows.slice(0, limit) : rows).map((row) =>
    pickBotColumns(definition, row),
  );

  return NextResponse.json(
    {
      ok: true,
      scope,
      action,
      source: definition.view,
      applied: parsed.applied,
      count: picked.length,
      has_more: hasMore,
      rows: picked,
      untrusted_text_fields: definition.untrustedTextColumns,
    },
    { status: 200, headers: NO_STORE },
  );
}
