/**
 * 만료된 Signed URL을 다시 발급받을지 판단합니다 (GitHub Issue #33 · M-9).
 *
 * 비공개 버킷의 사진은 서버가 화면을 그릴 때 5분짜리 Signed URL로 내려 줍니다
 * (`SIGNED_URL_TTL_SECONDS`). 화면을 5분 넘게 열어 둔 뒤 처음 그려지는 사진(매뉴얼
 * 아코디언을 나중에 펼침, 확대 보기, 편집 창 미리보기)은 만료된 주소로 요청해 깨집니다.
 * 이때 `router.refresh()`로 서버 화면을 다시 받아 새 주소를 얻습니다.
 *
 * 자동 재발급에는 두 가지 한도를 둡니다.
 * - 사진 한 장은 한 번만 자동으로 시도합니다. 파일이 실제로 없으면 새 주소도 실패하므로,
 *   한도가 없으면 실패 → 갱신 → 실패가 끝없이 반복됩니다.
 * - 여러 장이 한꺼번에 깨져도 갱신은 한 번이면 충분하므로, 짧은 간격 안의 요청은 하나로 묶습니다.
 */
export const SIGNED_URL_AUTO_RELOAD_MIN_INTERVAL_MS = 5_000;

export interface SignedUrlReloadGate {
  /** 지금 갱신을 시작해도 되면 `true`를 돌려주고 시각을 기록합니다. */
  tryAcquire(now: number): boolean;
  /** 갱신을 시작하지 못했을 때(서버에 닿지 않음) 기록을 지워 다음 시도를 허용합니다. */
  release(): void;
}

export function createSignedUrlReloadGate(
  minIntervalMs: number = SIGNED_URL_AUTO_RELOAD_MIN_INTERVAL_MS,
): SignedUrlReloadGate {
  let lastAcquiredAt: number | null = null;

  return {
    tryAcquire(now) {
      if (lastAcquiredAt !== null) {
        const elapsedMs = now - lastAcquiredAt;
        // 기기 시계가 뒤로 돌아가 경과 시간이 음수면 갱신 쪽이 안전합니다.
        if (elapsedMs >= 0 && elapsedMs < minIntervalMs) return false;
      }
      lastAcquiredAt = now;
      return true;
    },
    release() {
      lastAcquiredAt = null;
    },
  };
}

/** 화면 전체가 함께 쓰는 문. `router.refresh()` 한 번이 화면의 모든 주소를 새로 받습니다. */
export const signedUrlReloadGate = createSignedUrlReloadGate();

/**
 * 지금 보여 줄 주소가 실패한 주소인지 판단합니다. 갱신으로 주소가 바뀌면 실패 기록과
 * 달라지므로 자리표시가 풀리고 사진을 다시 시도합니다.
 */
export function isSignedImageBroken(
  src: string | null | undefined,
  failedSrc: string | null,
): boolean {
  if (!src) return true;
  return failedSrc === src;
}

export function shouldAutoReloadSignedUrl(params: {
  /** 이 사진이 이미 자동 재발급을 한 번 썼는지. */
  hasAutoReloaded: boolean;
  gate: SignedUrlReloadGate;
  now: number;
}): boolean {
  if (params.hasAutoReloaded) return false;
  return params.gate.tryAcquire(params.now);
}
