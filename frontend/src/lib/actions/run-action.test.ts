import { afterEach, describe, expect, it, vi } from "vitest";

class FakeRouterError extends Error {}

vi.mock("next/navigation", () => ({
  // Mirrors Next's contract: framework control-flow errors are thrown again.
  unstable_rethrow: (error: unknown) => {
    if (error instanceof FakeRouterError) throw error;
  },
}));

import {
  ACTION_OFFLINE_MESSAGE,
  ACTION_REQUEST_FAILED_MESSAGE,
  runAction,
} from "./run-action";

function stubOnline(onLine: boolean) {
  vi.stubGlobal("navigator", { onLine });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("runAction", () => {
  it("returns the action result unchanged when the action resolves", async () => {
    // Arrange
    stubOnline(true);
    const result = { ok: true as const, value: 42 };

    // Act & Assert
    await expect(runAction(async () => result)).resolves.toBe(result);
  });

  it("passes a failure the action returned through untouched", async () => {
    stubOnline(true);
    const failure = { ok: false as const, code: "PAYROLL_LOCKED", message: "잠긴 월" };

    await expect(runAction(async () => failure)).resolves.toBe(failure);
  });

  it("turns a thrown action into an inline failure instead of rejecting (H-4)", async () => {
    stubOnline(true);

    const res = await runAction(async () => {
      throw new Error("Failed to fetch");
    });

    expect(res).toEqual({
      ok: false,
      code: "REQUEST_FAILED",
      message: ACTION_REQUEST_FAILED_MESSAGE,
    });
  });

  it("does not call the action at all while the browser is offline", async () => {
    stubOnline(false);
    const call = vi.fn(async () => ({ ok: true as const }));

    const res = await runAction(call);

    expect(call).not.toHaveBeenCalled();
    expect(res).toEqual({
      ok: false,
      code: "OFFLINE",
      message: ACTION_OFFLINE_MESSAGE,
    });
  });

  it("reports offline when the connection drops while the action is in flight", async () => {
    stubOnline(true);

    const res = await runAction(async () => {
      stubOnline(false);
      throw new TypeError("Failed to fetch");
    });

    expect(res).toMatchObject({ ok: false, code: "OFFLINE" });
  });

  it("lets Next.js control-flow errors (redirect, notFound) propagate", async () => {
    stubOnline(true);
    const redirectError = new FakeRouterError("NEXT_REDIRECT");

    await expect(
      runAction(async () => {
        throw redirectError;
      }),
    ).rejects.toBe(redirectError);
  });

  it("works where navigator is not defined", async () => {
    vi.stubGlobal("navigator", undefined);

    await expect(runAction(async () => "ok")).resolves.toBe("ok");
  });
});
