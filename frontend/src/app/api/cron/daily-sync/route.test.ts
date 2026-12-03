import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { verifyCronSecret } from "@/lib/cron/auth";

const mockLimit = vi.fn();
const mockSelect = vi.fn(() => ({ limit: mockLimit }));
const mockFrom = vi.fn(() => ({ select: mockSelect }));

vi.mock("@/lib/supabase/admin", () => ({
  createSupabaseAdminClient: () => ({
    from: mockFrom,
  }),
}));

import { POST } from "./route";

describe("verifyCronSecret", () => {
  it("returns true for exact match and false for mismatch or empty values", () => {
    expect(verifyCronSecret("top-secret-token", "top-secret-token")).toBe(true);
    expect(verifyCronSecret("top-secret-token", "different-token")).toBe(false);
    expect(verifyCronSecret("short", "much-longer-secret")).toBe(false);
    expect(verifyCronSecret("", "secret")).toBe(false);
    expect(verifyCronSecret(null, "secret")).toBe(false);
    expect(verifyCronSecret("secret", undefined)).toBe(false);
  });
});

describe("POST /api/cron/daily-sync", () => {
  const originalCronSecret = process.env.CRON_SECRET;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = "test-cron-secret-value";
  });

  afterEach(() => {
    if (originalCronSecret === undefined) {
      delete process.env.CRON_SECRET;
    } else {
      process.env.CRON_SECRET = originalCronSecret;
    }
  });

  it("returns 500 when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;

    const req = new Request("https://bulkuk-prod.gocks1180.workers.dev/api/cron/daily-sync", {
      method: "POST",
      headers: { "x-cron-secret": "anything" },
    });
    const res = await POST(req);
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      ok: false,
      code: "CRON_SECRET_NOT_CONFIGURED",
    });
  });

  it("returns 401 when X-Cron-Secret header is missing or invalid", async () => {
    const missingRes = await POST(
      new Request("https://bulkuk-prod.gocks1180.workers.dev/api/cron/daily-sync", {
        method: "POST",
      }),
    );
    expect(missingRes.status).toBe(401);

    const invalidRes = await POST(
      new Request("https://bulkuk-prod.gocks1180.workers.dev/api/cron/daily-sync", {
        method: "POST",
        headers: { "x-cron-secret": "wrong-secret" },
      }),
    );
    expect(invalidRes.status).toBe(401);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("returns 200 keep_alive when secret matches and lightweight query succeeds", async () => {
    mockLimit.mockResolvedValueOnce({ data: [{ id: "store-1" }], error: null });

    const res = await POST(
      new Request("https://bulkuk-prod.gocks1180.workers.dev/api/cron/daily-sync", {
        method: "POST",
        headers: { "x-cron-secret": "test-cron-secret-value" },
      }),
    );

    expect(res.status).toBe(200);
    expect(mockFrom).toHaveBeenCalledWith("stores");
    expect(mockSelect).toHaveBeenCalledWith("id");
    expect(mockLimit).toHaveBeenCalledWith(1);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      mode: "keep_alive",
    });
  });

  it("returns 500 when lightweight keep-alive query returns an error", async () => {
    mockLimit.mockResolvedValueOnce({
      data: null,
      error: { message: "connection error" },
    });

    const res = await POST(
      new Request("https://bulkuk-prod.gocks1180.workers.dev/api/cron/daily-sync", {
        method: "POST",
        headers: { "x-cron-secret": "test-cron-secret-value" },
      }),
    );

    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({
      ok: false,
      code: "KEEP_ALIVE_QUERY_FAILED",
    });
  });
});
