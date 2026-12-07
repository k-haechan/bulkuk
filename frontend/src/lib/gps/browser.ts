"use client";

export interface BrowserGpsFix {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export type BrowserGpsResult =
  | { ok: true; fix: BrowserGpsFix }
  | {
      ok: false;
      code:
        | "OFFLINE"
        | "UNSUPPORTED"
        | "PERMISSION_DENIED"
        | "TIMEOUT"
        | "UNAVAILABLE";
      message: string;
    };

export const HIGH_ACCURACY_GPS_THRESHOLD_M = 50;

export function measureHighAccuracyGps(
  timeoutMs: number = 8000,
): Promise<BrowserGpsResult> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined") {
      resolve({
        ok: false,
        code: "UNSUPPORTED",
        message: "브라우저 위치 서비스를 사용할 수 없는 환경입니다.",
      });
      return;
    }

    if (!navigator.onLine) {
      resolve({
        ok: false,
        code: "OFFLINE",
        message: "오프라인 상태입니다. 네트워크 연결 후 다시 시도해 주세요.",
      });
      return;
    }

    if (!("geolocation" in navigator)) {
      resolve({
        ok: false,
        code: "UNSUPPORTED",
        message: "이 기기에서는 GPS 위치 기능을 지원하지 않습니다.",
      });
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (position) => {
        resolve({
          ok: true,
          fix: {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            accuracy: Math.round(position.coords.accuracy * 10) / 10,
          },
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve({
            ok: false,
            code: "PERMISSION_DENIED",
            message:
              "위치 권한이 거부되었습니다. 브라우저 설정에서 위치 권한을 허용해 주세요.",
          });
          return;
        }
        if (err.code === err.TIMEOUT) {
          resolve({
            ok: false,
            code: "TIMEOUT",
            message:
              "GPS 측정 시간이 초과되었습니다(8초). 창가나 입구 쪽에서 다시 측정해 주세요.",
          });
          return;
        }
        resolve({
          ok: false,
          code: "UNAVAILABLE",
          message:
            "현재 위치를 확인할 수 없습니다. 기기 위치 서비스가 켜져 있는지 확인해 주세요.",
        });
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: timeoutMs,
      },
    );
  });
}
