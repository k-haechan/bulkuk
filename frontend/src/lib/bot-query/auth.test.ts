import { describe, expect, it } from "vitest";
import { readBotQueryConfig, resolveBotScope } from "./auth";

const STORE_ID = "11111111-2222-4333-8444-555555555555";
const ATTENDANCE = "attendance-token-0123456789-abcdefghij";
const OPERATIONS = "operations-token-0123456789-abcdefghij";
const SUPPORT = "support-token-0123456789-abcdefghijklm";

function env(overrides: Record<string, string | undefined> = {}) {
  return {
    BOT_QUERY_STORE_ID: STORE_ID,
    BOT_QUERY_TOKEN_ATTENDANCE: ATTENDANCE,
    BOT_QUERY_TOKEN_OPERATIONS: OPERATIONS,
    BOT_QUERY_TOKEN_SUPPORT: SUPPORT,
    ...overrides,
  };
}

describe("readBotQueryConfig", () => {
  it("reads the store and one token per scope", () => {
    const config = readBotQueryConfig(env());
    expect(config).toEqual({
      ok: true,
      storeId: STORE_ID,
      tokens: [
        { scope: "ATTENDANCE", token: ATTENDANCE },
        { scope: "OPERATIONS", token: OPERATIONS },
        { scope: "SUPPORT", token: SUPPORT },
      ],
    });
  });

  it("keeps the other scopes working when one bot is not connected yet", () => {
    const config = readBotQueryConfig(
      env({ BOT_QUERY_TOKEN_OPERATIONS: undefined, BOT_QUERY_TOKEN_SUPPORT: "" }),
    );
    expect(config.ok && config.tokens.map((entry) => entry.scope)).toEqual([
      "ATTENDANCE",
    ]);
  });

  it("ignores whitespace pasted around a token (a trailing newline must not lock the bot out)", () => {
    const config = readBotQueryConfig(
      env({
        BOT_QUERY_TOKEN_ATTENDANCE: `${ATTENDANCE}\n`,
        BOT_QUERY_TOKEN_OPERATIONS: `  ${OPERATIONS}\t`,
        BOT_QUERY_TOKEN_SUPPORT: " \n ",
      }),
    );
    expect(config).toEqual({
      ok: true,
      storeId: STORE_ID,
      tokens: [
        { scope: "ATTENDANCE", token: ATTENDANCE },
        { scope: "OPERATIONS", token: OPERATIONS },
      ],
    });
    // 헤더로 온 원래 토큰과 맞아야 한다.
    expect(resolveBotScope(ATTENDANCE, config.ok ? config.tokens : [])).toBe("ATTENDANCE");

    // 공백을 뺀 길이와 값으로 검사한다.
    expect(
      readBotQueryConfig(env({ BOT_QUERY_TOKEN_SUPPORT: `too-short${" ".repeat(40)}` })),
    ).toEqual({ ok: false, reason: "TOKEN_TOO_SHORT" });
    expect(
      readBotQueryConfig(env({ BOT_QUERY_TOKEN_SUPPORT: `${ATTENDANCE}\n` })),
    ).toEqual({ ok: false, reason: "TOKEN_SHARED_BETWEEN_SCOPES" });
  });

  it("fails closed on a missing or malformed store id", () => {
    expect(readBotQueryConfig(env({ BOT_QUERY_STORE_ID: undefined }))).toEqual({
      ok: false,
      reason: "STORE_ID_MISSING",
    });
    expect(readBotQueryConfig(env({ BOT_QUERY_STORE_ID: "  " }))).toEqual({
      ok: false,
      reason: "STORE_ID_MISSING",
    });
    expect(
      readBotQueryConfig(env({ BOT_QUERY_STORE_ID: "1 OR 1=1" })),
    ).toEqual({ ok: false, reason: "STORE_ID_INVALID" });
  });

  it("fails closed when no token, a short token or a shared token is configured", () => {
    expect(
      readBotQueryConfig({ BOT_QUERY_STORE_ID: STORE_ID }),
    ).toEqual({ ok: false, reason: "NO_TOKEN_CONFIGURED" });
    expect(
      readBotQueryConfig(env({ BOT_QUERY_TOKEN_SUPPORT: "too-short" })),
    ).toEqual({ ok: false, reason: "TOKEN_TOO_SHORT" });
    expect(
      readBotQueryConfig(env({ BOT_QUERY_TOKEN_SUPPORT: ATTENDANCE })),
    ).toEqual({ ok: false, reason: "TOKEN_SHARED_BETWEEN_SCOPES" });
  });
});

describe("resolveBotScope", () => {
  const config = readBotQueryConfig(env());
  const tokens = config.ok ? config.tokens : [];

  it("maps each token to exactly its own scope", () => {
    expect(resolveBotScope(ATTENDANCE, tokens)).toBe("ATTENDANCE");
    expect(resolveBotScope(OPERATIONS, tokens)).toBe("OPERATIONS");
    expect(resolveBotScope(SUPPORT, tokens)).toBe("SUPPORT");
  });

  it("rejects missing, empty, partial and padded tokens", () => {
    expect(resolveBotScope(null, tokens)).toBeNull();
    expect(resolveBotScope(undefined, tokens)).toBeNull();
    expect(resolveBotScope("", tokens)).toBeNull();
    expect(resolveBotScope(SUPPORT.slice(0, -1), tokens)).toBeNull();
    expect(resolveBotScope(`${SUPPORT} `, tokens)).toBeNull();
    expect(resolveBotScope(SUPPORT.toUpperCase(), tokens)).toBeNull();
  });

  it("rejects everything when no token is configured", () => {
    expect(resolveBotScope(SUPPORT, [])).toBeNull();
  });
});
