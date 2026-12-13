import { describe, expect, it } from "vitest";
import {
  createForwardedSessionHeaders,
  FORWARDED_SESSION_HEADER,
  FORWARDED_SESSION_SIG_HEADER,
  FORWARDED_SESSION_TTL_MS,
  readVerifiedForwardedSession,
  resolveSessionForwardSecret,
  stripForwardedSessionHeaders,
} from "./forwarded-session";
import type { AuthSessionState } from "@/types/auth";

const SECRET = "test-session-forward-secret-0123456789";

const ACTIVE_OWNER: AuthSessionState = {
  status: "active",
  authUserId: "auth-owner-1",
  profile: {
    id: "prof-owner-1",
    storeId: "store-1",
    authUserId: "auth-owner-1",
    name: "사장님(테스트)",
    role: "OWNER",
    isActive: true,
  },
  storeName: "벌컥(Bulkuk) 송리단길점",
};

describe("forwarded-session HMAC signing and verification", () => {
  it("round-trips UTF-8 Korean active session state with valid HMAC signature", async () => {
    const now = 1_765_000_000_000;
    const signed = await createForwardedSessionHeaders(ACTIVE_OWNER, SECRET, now);
    expect(signed).not.toBeNull();

    const headers = new Headers();
    headers.set(FORWARDED_SESSION_HEADER, signed!.payload);
    headers.set(FORWARDED_SESSION_SIG_HEADER, signed!.signature);

    const verified = await readVerifiedForwardedSession(
      headers,
      SECRET,
      now + 1500,
    );
    expect(verified).toEqual(ACTIVE_OWNER);
  });

  it("rejects tampered payload or wrong secret", async () => {
    const now = 1_765_000_000_000;
    const signed = await createForwardedSessionHeaders(ACTIVE_OWNER, SECRET, now);
    const headers = new Headers();
    headers.set(FORWARDED_SESSION_HEADER, `${signed!.payload}A`);
    headers.set(FORWARDED_SESSION_SIG_HEADER, signed!.signature);

    expect(
      await readVerifiedForwardedSession(headers, SECRET, now + 100),
    ).toBeNull();

    const validHeaders = new Headers();
    validHeaders.set(FORWARDED_SESSION_HEADER, signed!.payload);
    validHeaders.set(FORWARDED_SESSION_SIG_HEADER, signed!.signature);
    expect(
      await readVerifiedForwardedSession(validHeaders, "wrong-secret", now + 100),
    ).toBeNull();
  });

  it("rejects expired forwarded session headers beyond TTL", async () => {
    const now = 1_765_000_000_000;
    const signed = await createForwardedSessionHeaders(ACTIVE_OWNER, SECRET, now);
    const headers = new Headers();
    headers.set(FORWARDED_SESSION_HEADER, signed!.payload);
    headers.set(FORWARDED_SESSION_SIG_HEADER, signed!.signature);

    expect(
      await readVerifiedForwardedSession(
        headers,
        SECRET,
        now + FORWARDED_SESSION_TTL_MS + 1,
      ),
    ).toBeNull();
  });

  it("strips external forwarded session headers cleanly", () => {
    const headers = new Headers({
      [FORWARDED_SESSION_HEADER]: "forged",
      [FORWARDED_SESSION_SIG_HEADER]: "forged-sig",
      "x-other": "keep",
    });
    stripForwardedSessionHeaders(headers);
    expect(headers.get(FORWARDED_SESSION_HEADER)).toBeNull();
    expect(headers.get(FORWARDED_SESSION_SIG_HEADER)).toBeNull();
    expect(headers.get("x-other")).toBe("keep");
  });
});

// GitHub Issue #47: 서명 키는 전용 시크릿만 쓰고, 쓸 수 없으면 포워딩을 끈다.
describe("resolveSessionForwardSecret", () => {
  const SERVICE_ROLE_KEY = "service-role-key-that-bypasses-rls-0123456789";
  const FORWARD_SECRET = "dedicated-forward-secret-0123456789abcdef";

  it("returns the dedicated secret, trimmed", () => {
    expect(
      resolveSessionForwardSecret({
        SESSION_FORWARD_SECRET: `  ${FORWARD_SECRET}\n`,
        SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
      }),
    ).toBe(FORWARD_SECRET);
  });

  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["blank", "   "],
    ["shorter than 32 characters", "short-secret"],
  ])("turns forwarding off when the secret is %s", (_label, value) => {
    expect(
      resolveSessionForwardSecret({
        SESSION_FORWARD_SECRET: value,
        SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
      }),
    ).toBeUndefined();
  });

  it("never falls back to the service role key", () => {
    expect(
      resolveSessionForwardSecret({ SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY }),
    ).toBeUndefined();
  });

  it("refuses a secret that is a copy of the service role key", () => {
    expect(
      resolveSessionForwardSecret({
        SESSION_FORWARD_SECRET: SERVICE_ROLE_KEY,
        SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
      }),
    ).toBeUndefined();
  });

  it("makes signing and verification no-ops when the secret is unusable", async () => {
    const secret = resolveSessionForwardSecret({ SESSION_FORWARD_SECRET: "" });
    expect(await createForwardedSessionHeaders(ACTIVE_OWNER, secret)).toBeNull();

    const signed = await createForwardedSessionHeaders(ACTIVE_OWNER, FORWARD_SECRET);
    const headers = new Headers();
    headers.set(FORWARDED_SESSION_HEADER, signed!.payload);
    headers.set(FORWARDED_SESSION_SIG_HEADER, signed!.signature);
    expect(await readVerifiedForwardedSession(headers, secret)).toBeNull();
  });
});
