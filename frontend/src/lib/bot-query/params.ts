import {
  BOT_QUERY_DEFAULT_LIMIT,
  BOT_QUERY_MAX_KEYWORD_LENGTH,
  BOT_QUERY_MAX_LIMIT,
  BOT_QUERY_MAX_RANGE_DAYS,
  INQUIRY_CATEGORIES,
  INQUIRY_STATUSES,
  type BotActionDefinition,
  type BotParamName,
} from "@/lib/bot-query/actions";

/**
 * Validates the `params` object of a bot-query request and turns it into the
 * named arguments of the action's PostgreSQL function.
 *
 * Unknown keys are rejected instead of ignored: a bot that sends `store_id`,
 * `sql` or `select` gets a 400, not a silently different query.
 */

export type BotParamsResult =
  | {
      ok: true;
      /** Named arguments for the read function (without `p_store_id`). */
      rpcArgs: Record<string, string | number | null>;
      /** What was actually applied, echoed back to the bot. */
      applied: Record<string, string | number>;
    }
  | { ok: false; field: string };

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;
// C0/C1 control characters, including NUL, tab and newline.
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/;

/** Days since the epoch for a real calendar date, or null (rejects 2026-02-30). */
function toEpochDay(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = DATE_PATTERN.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const time = Date.UTC(year, month - 1, day);
  const date = new Date(time);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return Math.floor(time / DAY_MS);
}

function fromEpochDay(epochDay: number): string {
  return new Date(epochDay * DAY_MS).toISOString().slice(0, 10);
}

function fail(field: string): BotParamsResult {
  return { ok: false, field };
}

/**
 * @param todayBusinessDate KST 06:00-boundary business date (`YYYY-MM-DD`) from the server clock.
 */
export function parseBotParams(
  definition: BotActionDefinition,
  rawParams: unknown,
  todayBusinessDate: string,
): BotParamsResult {
  if (rawParams === undefined || rawParams === null) {
    rawParams = {};
  }
  if (typeof rawParams !== "object" || Array.isArray(rawParams)) {
    return fail("params");
  }

  const params = rawParams as Record<string, unknown>;
  const allowed = new Set<string>(definition.params);
  for (const key of Object.keys(params)) {
    if (!allowed.has(key)) return fail(key);
  }
  const has = (name: BotParamName) =>
    allowed.has(name) && params[name] !== undefined && params[name] !== null;

  const rpcArgs: Record<string, string | number | null> = {};
  const applied: Record<string, string | number> = {};

  if (definition.defaultWindow) {
    const today = toEpochDay(todayBusinessDate);
    if (today === null) return fail("from_date");

    let from: number | null;
    let to: number | null;
    if (has("from_date") || has("to_date")) {
      // One bound alone keeps the default width, anchored on the bound that was sent.
      const width = definition.defaultWindow.back + definition.defaultWindow.ahead;
      from = has("from_date") ? toEpochDay(params.from_date) : null;
      to = has("to_date") ? toEpochDay(params.to_date) : null;
      if (has("from_date") && from === null) return fail("from_date");
      if (has("to_date") && to === null) return fail("to_date");
      if (from === null && to !== null) from = to - width;
      if (to === null && from !== null) to = from + width;
    } else {
      from = today - definition.defaultWindow.back;
      to = today + definition.defaultWindow.ahead;
    }
    if (from === null || to === null) return fail("from_date");
    if (to < from) return fail("to_date");
    if (to - from > BOT_QUERY_MAX_RANGE_DAYS) return fail("to_date");

    rpcArgs.p_from = fromEpochDay(from);
    rpcArgs.p_to = fromEpochDay(to);
    applied.from_date = rpcArgs.p_from;
    applied.to_date = rpcArgs.p_to;
  }

  if (allowed.has("limit")) {
    let limit = BOT_QUERY_DEFAULT_LIMIT;
    if (has("limit")) {
      const value = params.limit;
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > BOT_QUERY_MAX_LIMIT
      ) {
        return fail("limit");
      }
      limit = value;
    }
    rpcArgs.p_limit = limit;
    applied.limit = limit;
  }

  if (allowed.has("keyword")) {
    rpcArgs.p_keyword = null;
    if (has("keyword")) {
      const value = params.keyword;
      if (typeof value !== "string") return fail("keyword");
      const keyword = value.trim();
      if (
        keyword.length < 1 ||
        keyword.length > BOT_QUERY_MAX_KEYWORD_LENGTH ||
        CONTROL_CHARACTERS.test(keyword)
      ) {
        return fail("keyword");
      }
      rpcArgs.p_keyword = keyword;
      applied.keyword = keyword;
    }
  }

  if (allowed.has("category")) {
    rpcArgs.p_category = null;
    if (has("category")) {
      const value = params.category;
      if (
        typeof value !== "string" ||
        !(INQUIRY_CATEGORIES as ReadonlyArray<string>).includes(value)
      ) {
        return fail("category");
      }
      rpcArgs.p_category = value;
      applied.category = value;
    }
  }

  if (allowed.has("status")) {
    rpcArgs.p_status = null;
    if (has("status")) {
      const value = params.status;
      if (
        typeof value !== "string" ||
        !(INQUIRY_STATUSES as ReadonlyArray<string>).includes(value)
      ) {
        return fail("status");
      }
      rpcArgs.p_status = value;
      applied.status = value;
    }
  }

  return { ok: true, rpcArgs, applied };
}
