import { unstable_rethrow } from "next/navigation";
import { isBrowserOffline } from "@/lib/network/online-status";

/**
 * Client-side guard around Server Action calls (GitHub Issue #33 · H-4).
 *
 * Server Actions in this app report expected failures by returning
 * `{ ok: false, message }`. A dropped connection or a server crash makes the
 * call reject instead, and inside `startTransition(async …)` that rejection
 * reaches the route error boundary: the whole screen is replaced and whatever
 * the user typed (close wizard, forms) is lost. `runAction` converts the
 * rejection into the same `{ ok: false, message }` shape so every call site can
 * show it inline and keep its state.
 */

export interface ActionTransportFailure {
  ok: false;
  code: "OFFLINE" | "REQUEST_FAILED";
  message: string;
}

export const ACTION_OFFLINE_MESSAGE =
  "오프라인 상태예요. 네트워크 연결을 확인한 뒤 다시 시도해 주세요. 입력한 내용은 그대로 남아 있어요.";

export const ACTION_REQUEST_FAILED_MESSAGE =
  "요청을 완료하지 못했어요. 네트워크 연결을 확인한 뒤 다시 시도해 주세요. 입력한 내용은 그대로 남아 있어요.";

export async function runAction<T>(
  call: () => Promise<T>,
): Promise<T | ActionTransportFailure> {
  if (isBrowserOffline()) {
    return { ok: false, code: "OFFLINE", message: ACTION_OFFLINE_MESSAGE };
  }

  try {
    return await call();
  } catch (error: unknown) {
    // redirect() / notFound() are thrown by Next.js and must keep propagating.
    unstable_rethrow(error);

    return isBrowserOffline()
      ? { ok: false, code: "OFFLINE", message: ACTION_OFFLINE_MESSAGE }
      : {
          ok: false,
          code: "REQUEST_FAILED",
          message: ACTION_REQUEST_FAILED_MESSAGE,
        };
  }
}
