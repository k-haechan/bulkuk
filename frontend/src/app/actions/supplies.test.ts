import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UserRole } from "@/types/auth";

vi.mock("server-only", () => ({}));

// ----------------------------------------------------------------------------
// In-memory stand-in for `supply_requests` behind PostgREST + RLS.
//
// It keeps the two properties the actions depend on (GitHub Issue #33 · M-3):
//   1. A write that matches zero rows is NOT an error: `{ data: [], error: null }`.
//      Rows come back only when `.select()` is chained (otherwise `data: null`).
//   2. RLS silently narrows the affected rows. The predicates below mirror the
//      policies in `20261203000200_m1_rls_and_storage.sql` (4.14 supply_requests):
//      UPDATE — OWNER·MANAGER any row of the store, CREW own NEEDED rows only.
//      DELETE — OWNER any row, MANAGER·CREW own NEEDED rows only.
// ----------------------------------------------------------------------------

interface SupplyRow {
  id: string;
  store_id: string;
  item_name: string;
  quantity_note: string | null;
  urgency: "NORMAL" | "URGENT";
  status: "NEEDED" | "PURCHASED";
  requested_by: string;
  purchased_by: string | null;
  purchased_at: string | null;
}

interface Actor {
  id: string;
  storeId: string;
  role: UserRole;
}

const STORE = "store-1";
const OWNER: Actor = { id: "p-owner", storeId: STORE, role: "OWNER" };
const MANAGER: Actor = { id: "p-mgr", storeId: STORE, role: "MANAGER" };
const CREW: Actor = { id: "p-crew", storeId: STORE, role: "CREW" };
const OTHER_CREW_ID = "p-crew-2";

const fakeDb = vi.hoisted(() => ({
  rows: [] as SupplyRow[],
  actor: null as Actor | null,
  writeError: null as { message: string } | null,
  writeCount: 0,
}));

function rlsAllowsUpdate(row: SupplyRow, actor: Actor): boolean {
  if (row.store_id !== actor.storeId) return false;
  if (actor.role === "OWNER" || actor.role === "MANAGER") return true;
  return row.requested_by === actor.id && row.status === "NEEDED";
}

function rlsAllowsDelete(row: SupplyRow, actor: Actor): boolean {
  if (row.store_id !== actor.storeId) return false;
  if (actor.role === "OWNER") return true;
  return row.requested_by === actor.id && row.status === "NEEDED";
}

function createWriteBuilder(
  kind: "update" | "delete",
  patch: Partial<SupplyRow> = {},
) {
  const filters: Array<[keyof SupplyRow, unknown]> = [];
  let returning = false;

  function execute() {
    fakeDb.writeCount += 1;
    if (fakeDb.writeError) {
      return { data: null, error: fakeDb.writeError };
    }
    const actor = fakeDb.actor;
    if (!actor) throw new Error("fake db: actor not arranged");

    const affected = fakeDb.rows.filter(
      (row) =>
        filters.every(([column, value]) => row[column] === value) &&
        (kind === "update"
          ? rlsAllowsUpdate(row, actor)
          : rlsAllowsDelete(row, actor)),
    );

    if (kind === "update") {
      for (const row of affected) Object.assign(row, patch);
    } else {
      fakeDb.rows = fakeDb.rows.filter((row) => !affected.includes(row));
    }

    return {
      data: returning ? affected.map((row) => ({ id: row.id })) : null,
      error: null,
    };
  }

  const builder = {
    eq(column: keyof SupplyRow, value: unknown) {
      filters.push([column, value]);
      return builder;
    },
    select() {
      returning = true;
      return builder;
    },
    then<T>(resolve: (value: ReturnType<typeof execute>) => T) {
      return Promise.resolve(execute()).then(resolve);
    },
  };
  return builder;
}

const { mockGetAuthSessionState, mockRevalidatePath, mockNotifyDiscord } =
  vi.hoisted(() => ({
    mockGetAuthSessionState: vi.fn(),
    mockRevalidatePath: vi.fn(),
    mockNotifyDiscord: vi.fn(),
  }));

vi.mock("next/cache", () => ({ revalidatePath: mockRevalidatePath }));
vi.mock("next/server", () => ({
  after: (cb: () => unknown) => {
    void cb();
  },
}));
vi.mock("@/lib/auth/session", () => ({
  getAuthSessionState: mockGetAuthSessionState,
}));
vi.mock("@/lib/discord/notify", () => ({
  buildUrgentSupplyPayload: () => ({ embeds: [] }),
  notifyDiscord: mockNotifyDiscord,
}));
vi.mock("@/lib/supabase/server", () => ({
  createSupabaseServerClient: async () => ({
    from: () => ({
      update: (patch: Partial<SupplyRow>) => createWriteBuilder("update", patch),
      delete: () => createWriteBuilder("delete"),
    }),
  }),
}));

import {
  deleteSupplyRequestAction,
  markSupplyPurchasedAction,
  reopenSupplyRequestAction,
  updateSupplyRequestAction,
} from "./supplies";

function signInAs(actor: Actor) {
  fakeDb.actor = actor;
  mockGetAuthSessionState.mockResolvedValue({
    status: "active",
    authUserId: `auth-${actor.id}`,
    profile: {
      id: actor.id,
      storeId: actor.storeId,
      authUserId: `auth-${actor.id}`,
      name: actor.id,
      role: actor.role,
      isActive: true,
    },
    storeName: "송리단길 벌컥",
  });
}

function seed(overrides: Partial<SupplyRow> & { id: string }): SupplyRow {
  const row: SupplyRow = {
    store_id: STORE,
    item_name: "탄산수",
    quantity_note: "1박스",
    urgency: "NORMAL",
    status: "NEEDED",
    requested_by: OTHER_CREW_ID,
    purchased_by: null,
    purchased_at: null,
    ...overrides,
  };
  fakeDb.rows.push(row);
  return row;
}

function seedPurchased(overrides: Partial<SupplyRow> & { id: string }) {
  return seed({
    status: "PURCHASED",
    purchased_by: OWNER.id,
    purchased_at: "2026-12-08T10:00:00.000Z",
    ...overrides,
  });
}

function findRow(id: string): SupplyRow | undefined {
  return fakeDb.rows.find((row) => row.id === id);
}

const EDIT = {
  itemName: "레몬",
  quantityNote: "2kg",
  urgency: "URGENT",
} as const;

describe("supply request Server Actions (GitHub Issue #33 · M-3)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    fakeDb.rows = [];
    fakeDb.actor = null;
    fakeDb.writeError = null;
    fakeDb.writeCount = 0;
  });

  describe("updateSupplyRequestAction", () => {
    it("lets a MANAGER edit another member's NEEDED request", async () => {
      // Arrange
      signInAs(MANAGER);
      seed({ id: "s-1", requested_by: OTHER_CREW_ID });

      // Act
      const res = await updateSupplyRequestAction({ id: "s-1", ...EDIT });

      // Assert
      expect(res).toEqual({ ok: true, id: "s-1" });
      expect(findRow("s-1")).toMatchObject({
        item_name: "레몬",
        quantity_note: "2kg",
        urgency: "URGENT",
        status: "NEEDED",
      });
    });

    it("rejects a MANAGER edit of a PURCHASED request and leaves the row untouched", async () => {
      signInAs(MANAGER);
      seedPurchased({ id: "s-done", requested_by: MANAGER.id });

      const res = await updateSupplyRequestAction({ id: "s-done", ...EDIT });

      expect(res.ok).toBe(false);
      expect(findRow("s-done")).toMatchObject({
        item_name: "탄산수",
        quantity_note: "1박스",
        urgency: "NORMAL",
        status: "PURCHASED",
      });
    });

    it("rejects a CREW edit of their own PURCHASED request", async () => {
      signInAs(CREW);
      seedPurchased({ id: "s-done", requested_by: CREW.id });

      const res = await updateSupplyRequestAction({ id: "s-done", ...EDIT });

      expect(res.ok).toBe(false);
      expect(findRow("s-done")?.item_name).toBe("탄산수");
    });

    it("reports failure instead of success when RLS filters a CREW edit of someone else's request down to zero rows", async () => {
      signInAs(CREW);
      seed({ id: "s-1", requested_by: OTHER_CREW_ID });

      const res = await updateSupplyRequestAction({ id: "s-1", ...EDIT });

      expect(res.ok).toBe(false);
      expect(findRow("s-1")?.item_name).toBe("탄산수");
    });

    it("lets a CREW member edit their own NEEDED request", async () => {
      signInAs(CREW);
      seed({ id: "s-mine", requested_by: CREW.id });

      const res = await updateSupplyRequestAction({ id: "s-mine", ...EDIT });

      expect(res).toEqual({ ok: true, id: "s-mine" });
      expect(findRow("s-mine")?.item_name).toBe("레몬");
    });

    it("keeps the OWNER able to edit any request, completed ones included (PRD M1-F10)", async () => {
      signInAs(OWNER);
      seedPurchased({ id: "s-done" });

      const res = await updateSupplyRequestAction({ id: "s-done", ...EDIT });

      expect(res).toEqual({ ok: true, id: "s-done" });
      expect(findRow("s-done")).toMatchObject({
        item_name: "레몬",
        status: "PURCHASED",
        purchased_by: OWNER.id,
      });
    });

    it("reports failure for a request that no longer exists", async () => {
      signInAs(MANAGER);

      const res = await updateSupplyRequestAction({ id: "s-gone", ...EDIT });

      expect(res.ok).toBe(false);
      // The list on screen is stale, so the routes are refreshed with the failure.
      expect(mockRevalidatePath).toHaveBeenCalledWith("/store/supplies");
    });

    it("never edits a request that belongs to another store", async () => {
      signInAs(OWNER);
      seed({ id: "s-other", store_id: "store-2" });

      const res = await updateSupplyRequestAction({ id: "s-other", ...EDIT });

      expect(res.ok).toBe(false);
      expect(findRow("s-other")?.item_name).toBe("탄산수");
    });

    it("reports failure when the database returns an error", async () => {
      signInAs(MANAGER);
      seed({ id: "s-1" });
      fakeDb.writeError = { message: "connection reset" };

      const res = await updateSupplyRequestAction({ id: "s-1", ...EDIT });

      expect(res.ok).toBe(false);
      expect(mockRevalidatePath).not.toHaveBeenCalled();
    });

    it("rejects invalid input before touching the database", async () => {
      signInAs(MANAGER);
      seed({ id: "s-1" });

      const res = await updateSupplyRequestAction({
        id: "s-1",
        itemName: "   ",
        urgency: "NORMAL",
      });

      expect(res.ok).toBe(false);
      expect(fakeDb.writeCount).toBe(0);
    });
  });

  describe("deleteSupplyRequestAction", () => {
    it("deletes the caller's own NEEDED request", async () => {
      signInAs(CREW);
      seed({ id: "s-mine", requested_by: CREW.id });

      const res = await deleteSupplyRequestAction("s-mine");

      expect(res.ok).toBe(true);
      expect(findRow("s-mine")).toBeUndefined();
    });

    it("reports failure when RLS blocks a CREW delete of someone else's request", async () => {
      signInAs(CREW);
      seed({ id: "s-1", requested_by: OTHER_CREW_ID });

      const res = await deleteSupplyRequestAction("s-1");

      expect(res.ok).toBe(false);
      expect(findRow("s-1")).toBeDefined();
    });

    it("reports failure when a MANAGER tries to delete another member's request", async () => {
      signInAs(MANAGER);
      seed({ id: "s-1", requested_by: OTHER_CREW_ID });

      const res = await deleteSupplyRequestAction("s-1");

      expect(res.ok).toBe(false);
      expect(findRow("s-1")).toBeDefined();
    });

    it("reports failure when a MANAGER tries to delete purchase history", async () => {
      signInAs(MANAGER);
      seedPurchased({ id: "s-done", requested_by: MANAGER.id });

      const res = await deleteSupplyRequestAction("s-done");

      expect(res.ok).toBe(false);
      expect(findRow("s-done")).toBeDefined();
    });

    it("lets the OWNER delete purchase history", async () => {
      signInAs(OWNER);
      seedPurchased({ id: "s-done" });

      const res = await deleteSupplyRequestAction("s-done");

      expect(res.ok).toBe(true);
      expect(findRow("s-done")).toBeUndefined();
    });

    it("reports failure for a request that was already deleted", async () => {
      signInAs(OWNER);

      const res = await deleteSupplyRequestAction("s-gone");

      expect(res.ok).toBe(false);
    });
  });

  describe("markSupplyPurchasedAction", () => {
    it("lets a MANAGER mark a NEEDED request as purchased", async () => {
      signInAs(MANAGER);
      seed({ id: "s-1" });

      const res = await markSupplyPurchasedAction("s-1");

      expect(res).toEqual({ ok: true, id: "s-1" });
      expect(findRow("s-1")).toMatchObject({
        status: "PURCHASED",
        purchased_by: MANAGER.id,
      });
      expect(findRow("s-1")?.purchased_at).toEqual(expect.any(String));
    });

    it("rejects CREW before touching the database", async () => {
      signInAs(CREW);
      seed({ id: "s-1", requested_by: CREW.id });

      const res = await markSupplyPurchasedAction("s-1");

      expect(res.ok).toBe(false);
      expect(fakeDb.writeCount).toBe(0);
      expect(findRow("s-1")?.status).toBe("NEEDED");
    });

    it("reports failure for a request that no longer exists", async () => {
      signInAs(MANAGER);

      const res = await markSupplyPurchasedAction("s-gone");

      expect(res.ok).toBe(false);
    });

    it("keeps the first purchaser when the request was already marked purchased", async () => {
      signInAs(MANAGER);
      seedPurchased({ id: "s-done" });

      const res = await markSupplyPurchasedAction("s-done");

      expect(res.ok).toBe(false);
      expect(findRow("s-done")).toMatchObject({
        status: "PURCHASED",
        purchased_by: OWNER.id,
        purchased_at: "2026-12-08T10:00:00.000Z",
      });
    });
  });

  describe("reopenSupplyRequestAction", () => {
    it("lets a MANAGER return a PURCHASED request to NEEDED", async () => {
      signInAs(MANAGER);
      seedPurchased({ id: "s-done" });

      const res = await reopenSupplyRequestAction("s-done");

      expect(res).toEqual({ ok: true, id: "s-done" });
      expect(findRow("s-done")).toMatchObject({
        status: "NEEDED",
        purchased_by: null,
        purchased_at: null,
      });
    });

    it("rejects CREW before touching the database", async () => {
      signInAs(CREW);
      seedPurchased({ id: "s-done", requested_by: CREW.id });

      const res = await reopenSupplyRequestAction("s-done");

      expect(res.ok).toBe(false);
      expect(fakeDb.writeCount).toBe(0);
    });

    it("reports failure for a request that no longer exists", async () => {
      signInAs(OWNER);

      const res = await reopenSupplyRequestAction("s-gone");

      expect(res.ok).toBe(false);
    });

    it("leaves a request that is already NEEDED untouched", async () => {
      signInAs(OWNER);
      seed({ id: "s-1" });

      const res = await reopenSupplyRequestAction("s-1");

      expect(res.ok).toBe(false);
      expect(findRow("s-1")?.status).toBe("NEEDED");
    });
  });

  it("rejects every mutation for a session that is not active", async () => {
    mockGetAuthSessionState.mockResolvedValue({ status: "unauthenticated" });
    seed({ id: "s-1" });

    const results = await Promise.all([
      updateSupplyRequestAction({ id: "s-1", ...EDIT }),
      deleteSupplyRequestAction("s-1"),
      markSupplyPurchasedAction("s-1"),
      reopenSupplyRequestAction("s-1"),
    ]);

    expect(results.every((res) => !res.ok)).toBe(true);
    expect(fakeDb.writeCount).toBe(0);
  });
});
