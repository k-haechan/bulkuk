import { beforeEach, describe, expect, it, vi } from "vitest";

const mockRpc = vi.fn();
const mockCreateAdmin = vi.fn(() => ({ rpc: mockRpc }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => mockCreateAdmin(),
}));

import {
  loadStaffBreakDefaults,
  loadStoreOperationStates,
  type SessionSupabaseClient,
} from "./server-lookups";

interface FakeQueryResult {
  data: unknown[] | null;
  error: { message: string } | null;
}

interface FakeSessionClient {
  client: SessionSupabaseClient;
  from: ReturnType<typeof vi.fn>;
  select: ReturnType<typeof vi.fn>;
  or: ReturnType<typeof vi.fn>;
}

/** Minimal chainable stand-in for the RLS session client's query builder. */
function createFakeSessionClient(result: FakeQueryResult): FakeSessionClient {
  const builder = {
    select: vi.fn(() => builder),
    eq: vi.fn(() => builder),
    or: vi.fn(() => builder),
    order: vi.fn(() => builder),
    then: (resolve: (value: FakeQueryResult) => unknown) =>
      Promise.resolve(result).then(resolve),
  };
  const from = vi.fn(() => builder);
  return {
    client: { from } as unknown as SessionSupabaseClient,
    from,
    select: builder.select,
    or: builder.or,
  };
}

const ACTOR = "11111111-1111-4111-8111-111111111111";
const STORE = "22222222-2222-4222-8222-222222222222";

beforeEach(() => {
  mockRpc.mockReset();
  mockCreateAdmin.mockClear();
  mockCreateAdmin.mockImplementation(() => ({ rpc: mockRpc }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("loadStoreOperationStates", () => {
  const params = { actorAuthUserId: ACTOR, storeId: STORE, from: "2026-11-01", to: "2026-11-30" };

  it("returns the server-only lookup result without touching the RLS session", async () => {
    // Arrange
    mockRpc.mockResolvedValue({
      data: [
        {
          id: "op-1",
          business_date: "2026-11-10",
          status: "CLOSED",
          opened_at: "2026-11-10T08:00:00+00:00",
          closed_at: "2026-11-10T17:00:00+00:00",
        },
      ],
      error: null,
    });
    const session = createFakeSessionClient({ data: [], error: null });

    // Act
    const result = await loadStoreOperationStates({
      sessionClient: session.client,
      ...params,
    });

    // Assert
    expect(mockRpc).toHaveBeenCalledWith("get_store_operation_states", {
      p_actor_auth_user_id: ACTOR,
      p_from: "2026-11-01",
      p_to: "2026-11-30",
    });
    expect(result).toEqual({
      ok: true,
      source: "lookup",
      states: [
        {
          id: "op-1",
          businessDate: "2026-11-10",
          status: "CLOSED",
          openedAt: "2026-11-10T08:00:00+00:00",
          closedAt: "2026-11-10T17:00:00+00:00",
        },
      ],
    });
    expect(session.from).not.toHaveBeenCalled();
  });

  it("falls back to the RLS session query when the lookup fails", async () => {
    mockRpc.mockResolvedValue({
      data: null,
      error: { message: "Could not find the function" },
    });
    const session = createFakeSessionClient({
      data: [
        {
          id: "op-2",
          business_date: "2026-12-05",
          status: "OPENED",
          opened_at: "2026-12-05T08:00:00+00:00",
          closed_at: null,
        },
      ],
      error: null,
    });

    const result = await loadStoreOperationStates({
      sessionClient: session.client,
      ...params,
    });

    expect(session.from).toHaveBeenCalledWith("daily_operations");
    expect(session.select).toHaveBeenCalledWith(
      "id, business_date, status, opened_at, closed_at",
    );
    expect(session.or).toHaveBeenCalledWith(
      "and(business_date.gte.2026-11-01,business_date.lte.2026-11-30),status.eq.OPENED",
    );
    expect(result).toEqual({
      ok: true,
      source: "session",
      states: [
        {
          id: "op-2",
          businessDate: "2026-12-05",
          status: "OPENED",
          openedAt: "2026-12-05T08:00:00+00:00",
          closedAt: null,
        },
      ],
    });
  });

  it("falls back when the admin client cannot be created", async () => {
    mockCreateAdmin.mockImplementation(() => {
      throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
    });
    const session = createFakeSessionClient({ data: [], error: null });

    const result = await loadStoreOperationStates({
      sessionClient: session.client,
      ...params,
    });

    expect(result).toEqual({ ok: true, source: "session", states: [] });
    expect(session.from).toHaveBeenCalledWith("daily_operations");
  });

  it("reports a failed read when both the lookup and the fallback fail", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    const session = createFakeSessionClient({
      data: null,
      error: { message: "also boom" },
    });

    const result = await loadStoreOperationStates({
      sessionClient: session.client,
      ...params,
    });

    expect(result).toEqual({ ok: false });
  });
});

describe("loadStaffBreakDefaults", () => {
  const params = { actorAuthUserId: ACTOR, storeId: STORE };

  it("maps the server-only lookup rows", async () => {
    mockRpc.mockResolvedValue({
      data: [
        {
          profile_id: "p-1",
          effective_from: "2026-10-01",
          pay_type: "HOURLY",
          default_break_minutes: 30,
        },
      ],
      error: null,
    });
    const session = createFakeSessionClient({ data: [], error: null });

    const defaults = await loadStaffBreakDefaults({
      sessionClient: session.client,
      ...params,
    });

    expect(mockRpc).toHaveBeenCalledWith("get_staff_break_defaults", {
      p_actor_auth_user_id: ACTOR,
    });
    expect(defaults).toEqual([
      {
        profileId: "p-1",
        effectiveFrom: "2026-10-01",
        payType: "HOURLY",
        defaultBreakMinutes: 30,
      },
    ]);
    expect(session.from).not.toHaveBeenCalled();
  });

  it("falls back to the RLS session query without selecting any pay amount", async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: "boom" } });
    const session = createFakeSessionClient({
      data: [
        {
          profile_id: "p-2",
          effective_from: "2026-10-01",
          pay_type: "MONTHLY",
          default_break_minutes: 0,
        },
      ],
      error: null,
    });

    const defaults = await loadStaffBreakDefaults({
      sessionClient: session.client,
      ...params,
    });

    expect(session.from).toHaveBeenCalledWith("employee_pay_terms");
    expect(session.select).toHaveBeenCalledWith(
      "profile_id, effective_from, pay_type, default_break_minutes",
    );
    expect(defaults).toEqual([
      {
        profileId: "p-2",
        effectiveFrom: "2026-10-01",
        payType: "MONTHLY",
        defaultBreakMinutes: 0,
      },
    ]);
  });
});
