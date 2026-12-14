import { createHash, timingSafeEqual } from "node:crypto";

/**
 * M1.5 Bot Add-on: token → scope resolution for `POST /api/bot-query`.
 *
 * Each resident bot holds exactly one token. The token decides the scope, and the
 * scope decides which actions may run. The store is never taken from the request:
 * it comes from `BOT_QUERY_STORE_ID` only (ADR-0025).
 */

export const BOT_SCOPES = ["ATTENDANCE", "OPERATIONS", "SUPPORT"] as const;
export type BotScope = (typeof BOT_SCOPES)[number];

export const BOT_TOKEN_ENV: Record<BotScope, string> = {
  ATTENDANCE: "BOT_QUERY_TOKEN_ATTENDANCE",
  OPERATIONS: "BOT_QUERY_TOKEN_OPERATIONS",
  SUPPORT: "BOT_QUERY_TOKEN_SUPPORT",
};

export const BOT_STORE_ENV = "BOT_QUERY_STORE_ID";

/** Shorter tokens are treated as a configuration error, not as a weak-but-valid secret. */
export const MIN_BOT_TOKEN_LENGTH = 32;

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BotQueryConfigError =
  | "STORE_ID_MISSING"
  | "STORE_ID_INVALID"
  | "NO_TOKEN_CONFIGURED"
  | "TOKEN_TOO_SHORT"
  | "TOKEN_SHARED_BETWEEN_SCOPES";

export type BotQueryConfig =
  | {
      ok: true;
      storeId: string;
      tokens: ReadonlyArray<{ scope: BotScope; token: string }>;
    }
  | { ok: false; reason: BotQueryConfigError };

type EnvSource = Record<string, string | undefined>;

/**
 * Reads the bot-query settings and fails closed: any broken setting disables the
 * whole endpoint instead of leaving one scope half-protected.
 */
export function readBotQueryConfig(env: EnvSource = process.env): BotQueryConfig {
  const storeId = env[BOT_STORE_ENV]?.trim();
  if (!storeId) return { ok: false, reason: "STORE_ID_MISSING" };
  if (!UUID_PATTERN.test(storeId)) return { ok: false, reason: "STORE_ID_INVALID" };

  const tokens: Array<{ scope: BotScope; token: string }> = [];
  for (const scope of BOT_SCOPES) {
    // A secret pasted with a trailing newline can never equal the header value
    // (HTTP strips it), so surrounding whitespace is dropped like for the store id.
    const token = env[BOT_TOKEN_ENV[scope]]?.trim();
    if (!token) continue;
    if (token.length < MIN_BOT_TOKEN_LENGTH) {
      return { ok: false, reason: "TOKEN_TOO_SHORT" };
    }
    tokens.push({ scope, token });
  }

  if (tokens.length === 0) return { ok: false, reason: "NO_TOKEN_CONFIGURED" };
  if (new Set(tokens.map((entry) => entry.token)).size !== tokens.length) {
    return { ok: false, reason: "TOKEN_SHARED_BETWEEN_SCOPES" };
  }

  return { ok: true, storeId: storeId.toLowerCase(), tokens };
}

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Finds the scope of a presented token. Every configured token is compared, with
 * a fixed-length digest, so the response time does not reveal which scope (or how
 * much of a token) matched.
 */
export function resolveBotScope(
  providedToken: string | null | undefined,
  tokens: ReadonlyArray<{ scope: BotScope; token: string }>,
): BotScope | null {
  if (!providedToken) return null;

  const providedDigest = digest(providedToken);
  let matched: BotScope | null = null;
  for (const entry of tokens) {
    if (timingSafeEqual(providedDigest, digest(entry.token))) {
      matched = entry.scope;
    }
  }
  return matched;
}
