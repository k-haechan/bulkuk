import "server-only";

/**
 * 서버가 만드는 문구(디스코드 알림 등)에 넣을 직원 이름을 읽는다 (GitHub Issue #33 · M-12).
 *
 * 알림에 들어가는 이름은 브라우저가 보낸 값을 쓰지 않는다. RPC 가 반환한 이름을 먼저 쓰고,
 * RPC 가 이름을 돌려주지 않는 경우에만 이 함수로 같은 매장 범위에서 읽는다.
 * `after()` 안에서 부르므로 어떤 경우에도 예외를 던지지 않는다.
 */

interface ProfileNameResult {
  data: { name?: unknown } | null;
  error: unknown;
}

interface ProfileNameReader {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        eq: (
          column: string,
          value: string,
        ) => {
          maybeSingle: () => PromiseLike<ProfileNameResult>;
        };
      };
    };
  };
}

export const UNKNOWN_PROFILE_NAME = "(이름 확인 불가)";

export async function lookupStoreProfileName(
  admin: unknown,
  storeId: string,
  profileId: string | null | undefined,
): Promise<string | null> {
  if (!profileId) {
    return null;
  }
  try {
    const { data, error } = await (admin as ProfileNameReader)
      .from("profiles")
      .select("name")
      .eq("store_id", storeId)
      .eq("id", profileId)
      .maybeSingle();
    if (error || !data || typeof data.name !== "string") {
      return null;
    }
    const name = data.name.trim();
    return name.length > 0 ? name : null;
  } catch {
    return null;
  }
}

/** RPC 가 돌려준 값이 비어 있지 않은 문자열일 때만 그 값을 쓴다. */
export function pickRpcText(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const name = value.trim();
  return name.length > 0 ? name : null;
}
