"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  LocateFixed,
  MapPin,
  RefreshCw,
  X,
} from "lucide-react";
import {
  HIGH_ACCURACY_GPS_THRESHOLD_M,
  measureHighAccuracyGps,
  type BrowserGpsFix,
} from "@/lib/gps/browser";
import { isAppReachable } from "@/lib/network/reachability";
import { formatKstTime } from "@/lib/time/format";

export interface ActiveAttendanceSummary {
  id: string;
  businessDate: string;
  clockInAt: string | null;
  clockOutAt: string | null;
  status: "NORMAL" | "ADJUSTED";
}

interface AttendanceSheetProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (message: string) => void;
  allowedRadiusM: number;
  currentBusinessDate: string;
  prevUnclosedDate: string | null;
  todayClosed: boolean;
  myAttendance: ActiveAttendanceSummary | null;
}

/** "마감 여부 다시 확인"이 서버에 닿지 못했을 때의 화면 전용 오류 코드. */
const RECHECK_FAILED_CODE = "RECHECK_FAILED";

interface ApiErrorState {
  code: string;
  message: string;
  distanceM?: number;
  allowedRadiusM?: number;
}

export function AttendanceSheet({
  open,
  onClose,
  onSuccess,
  allowedRadiusM,
  currentBusinessDate,
  prevUnclosedDate,
  todayClosed,
  myAttendance,
}: AttendanceSheetProps) {
  const [phase, setPhase] = useState<
    "idle" | "measuring" | "low_accuracy" | "submitting"
  >("idle");
  const [pendingFix, setPendingFix] = useState<BrowserGpsFix | null>(null);
  const [errorState, setErrorState] = useState<ApiErrorState | null>(null);
  const router = useRouter();
  const [isRechecking, startRecheck] = useTransition();

  // 전일 미마감·오늘 마감 여부는 다른 직원의 마감으로 바뀝니다. 시트를 열 때마다
  // 서버 상태를 다시 받아 와, 화면을 열어 둔 사이 풀린 차단이 남지 않게 합니다.
  // 서버에 닿지 않을 때의 갱신은 전체 페이지 이동으로 폴백하므로 먼저 확인합니다.
  useEffect(() => {
    if (!open) return;
    let isActive = true;
    void isAppReachable().then((isReachable) => {
      if (isActive && isReachable) router.refresh();
    });
    return () => {
      isActive = false;
    };
  }, [open, router]);

  if (!open) return null;

  const isClockedIn = Boolean(
    myAttendance?.clockInAt && !myAttendance?.clockOutAt,
  );
  const isCompletedToday = Boolean(
    myAttendance?.clockInAt &&
      myAttendance?.clockOutAt &&
      myAttendance.businessDate === currentBusinessDate,
  );
  const action: "CLOCK_IN" | "CLOCK_OUT" = isClockedIn
    ? "CLOCK_OUT"
    : "CLOCK_IN";

  const clockInBlockedReason =
    action === "CLOCK_IN"
      ? prevUnclosedDate
        ? `이전 영업일(${prevUnclosedDate}) 마감이 완료되지 않아 새 출근 체크를 할 수 없습니다.`
        : todayClosed
          ? "이미 마감 완료된 영업일에는 새로 출근 체크할 수 없습니다."
          : isCompletedToday
            ? "오늘 영업일 출퇴근 체크가 이미 완료되었습니다."
            : null
      : null;
  // 매장 마감 상태로 막힌 경우만 다시 확인할 수 있습니다 (본인 출퇴근 완료는 바뀌지 않음).
  const canRecheckBlock =
    action === "CLOCK_IN" && Boolean(prevUnclosedDate || todayClosed);

  function handleRecheck() {
    if (isRechecking) return;
    setErrorState(null);
    startRecheck(async () => {
      const isReachable = await isAppReachable();
      if (!isReachable) {
        setErrorState({
          code: RECHECK_FAILED_CODE,
          message: "네트워크 연결을 확인한 뒤 다시 시도해 주세요.",
        });
        return;
      }
      // await 뒤의 갱신도 대기 표시에 포함되도록 transition으로 다시 감쌉니다.
      startRecheck(() => {
        router.refresh();
      });
    });
  }

  async function submitFix(fix: BrowserGpsFix) {
    setPhase("submitting");
    setErrorState(null);

    try {
      const response = await fetch("/api/attendance/verify-gps", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          latitude: fix.latitude,
          longitude: fix.longitude,
          accuracy: fix.accuracy,
        }),
      });

      const json = (await response.json()) as {
        ok: boolean;
        code?: string;
        message?: string;
        distance_m?: number;
        allowed_radius_m?: number;
        recorded_at?: string;
      };

      if (!response.ok || !json.ok) {
        setErrorState({
          code: json.code ?? "ERROR",
          message:
            json.message ?? "출퇴근 체크 처리 중 오류가 발생했습니다.",
          distanceM: json.distance_m,
          allowedRadiusM: json.allowed_radius_m,
        });
        setPhase("idle");
        return;
      }

      const timeStr = json.recorded_at ? formatKstTime(json.recorded_at) : "";
      const distStr =
        typeof json.distance_m === "number"
          ? ` (${json.distance_m.toFixed(1)}m)`
          : "";
      setPendingFix(null);
      setPhase("idle");
      onSuccess(
        action === "CLOCK_IN"
          ? `출근 체크를 완료했어요 ${timeStr}${distStr}`
          : `퇴근 체크를 완료했어요 ${timeStr}${distStr}`,
      );
      onClose();
    } catch {
      setErrorState({
        code: "NETWORK_ERROR",
        message: "네트워크 연결을 확인한 뒤 다시 시도해 주세요.",
      });
      setPhase("idle");
    }
  }

  async function handleMeasureAndCheck() {
    if (phase === "measuring" || phase === "submitting") return;
    setErrorState(null);
    setPendingFix(null);
    setPhase("measuring");

    const measured = await measureHighAccuracyGps(8000);
    if (!measured.ok) {
      setErrorState({
        code: measured.code,
        message: measured.message,
      });
      setPhase("idle");
      return;
    }

    if (measured.fix.accuracy > HIGH_ACCURACY_GPS_THRESHOLD_M) {
      setPendingFix(measured.fix);
      setPhase("low_accuracy");
      return;
    }

    await submitFix(measured.fix);
  }

  function handleClose() {
    if (phase === "measuring" || phase === "submitting") return;
    setErrorState(null);
    setPendingFix(null);
    setPhase("idle");
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 md:items-center md:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="attendance-sheet-title"
    >
      <div className="w-full max-w-[480px] rounded-t-[18px] border border-[#42473d] bg-[#22251f] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl md:rounded-[17px] md:pb-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-md bg-[#33362f] px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
              <MapPin className="h-3 w-3 text-accent-amber" aria-hidden="true" />
              매장 반경 {allowedRadiusM}m GPS 검증
            </span>
            <h2
              id="attendance-sheet-title"
              className="mt-2 text-xl font-extrabold tracking-tight text-ink-primary"
            >
              {action === "CLOCK_OUT" ? "퇴근 체크" : "출근 체크"}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="닫기"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-line bg-bg-elevated text-ink-muted hover:text-ink-primary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Current Status Card */}
        <div className="mt-4 rounded-[12px] border border-border-line bg-bg-surface p-3.5">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span>대상 영업일</span>
            <span className="tabular-nums font-semibold text-ink-primary">
              {isClockedIn && myAttendance
                ? myAttendance.businessDate
                : currentBusinessDate}
            </span>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-ink-muted">
            <span>현재 상태</span>
            {isClockedIn && myAttendance?.clockInAt ? (
              <span className="inline-flex items-center gap-1.5 rounded-md bg-[#2e4033] px-2 py-0.5 font-semibold text-status-green tabular-nums">
                근무 중 · {formatKstTime(myAttendance.clockInAt)} 출근
              </span>
            ) : isCompletedToday &&
              myAttendance?.clockInAt &&
              myAttendance?.clockOutAt ? (
              <span className="inline-flex items-center gap-1.5 rounded-md bg-[#33362f] px-2 py-0.5 font-semibold text-[#c0c3b7] tabular-nums">
                퇴근 완료 · {formatKstTime(myAttendance.clockInAt)} –{" "}
                {formatKstTime(myAttendance.clockOutAt)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-md bg-[#33362f] px-2 py-0.5 font-semibold text-ink-muted">
                출근 전
              </span>
            )}
          </div>
        </div>

        {/* Blocked Notice */}
        {clockInBlockedReason && (
          <div
            role="alert"
            className="mt-4 flex items-start gap-2.5 rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3.5 text-xs leading-relaxed text-status-rose"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <p>{clockInBlockedReason}</p>
              {canRecheckBlock && (
                <button
                  type="button"
                  onClick={handleRecheck}
                  disabled={isRechecking}
                  className="mt-2 inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[#6b433b] bg-[#3b2622] px-3 text-xs font-semibold text-[#f3c1b0] transition-colors hover:bg-[#46302b] disabled:opacity-60"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${isRechecking ? "animate-spin" : ""}`}
                    aria-hidden="true"
                  />
                  {isRechecking ? "확인 중…" : "마감 여부 다시 확인"}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Low Accuracy Warning */}
        {phase === "low_accuracy" && pendingFix && (
          <div
            role="alert"
            className="mt-4 space-y-3 rounded-[11px] border border-[#6b5732] bg-[#2c2519] p-3.5"
          >
            <div className="flex items-start gap-2.5 text-xs leading-relaxed text-status-gold">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <p className="font-bold">
                  실내 GPS 정확도 낮음 (±{Math.round(pendingFix.accuracy)}m)
                </p>
                <p className="mt-1 text-ink-muted">
                  정확도가 50m를 넘으면 허용 반경 밖으로 판정될 수 있습니다.
                  창가나 매장 입구 쪽에서 다시 측정해 보세요.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleMeasureAndCheck}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-[9px] bg-accent-amber px-3 text-xs font-bold text-accent-amber-ink"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                다시 측정
              </button>
              <button
                type="button"
                onClick={() => void submitFix(pendingFix)}
                className="inline-flex min-h-[42px] items-center justify-center rounded-[9px] border border-[#454a40] bg-[#2a2e27] px-3 text-xs font-semibold text-ink-primary"
              >
                현재 값으로 시도
              </button>
            </div>
          </div>
        )}

        {/* Error Box (including 403 OUT_OF_RADIUS) */}
        {errorState && (
          <div
            role="alert"
            className="mt-4 rounded-[11px] border border-[#6b433b] bg-[#2e201d] p-3.5 text-xs leading-relaxed text-status-rose"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-1">
                <p className="font-bold">
                  {errorState.code === "OUT_OF_RADIUS"
                    ? "허용 반경 초과"
                    : errorState.code === RECHECK_FAILED_CODE
                      ? "마감 여부 확인 실패"
                      : "출퇴근 체크 실패"}
                </p>
                <p>{errorState.message}</p>
                {errorState.code === "OUT_OF_RADIUS" &&
                  typeof errorState.distanceM === "number" && (
                    <p className="tabular-nums text-[11px] text-ink-muted">
                      측정 거리 {errorState.distanceM.toFixed(1)}m / 허용 반경{" "}
                      {errorState.allowedRadiusM ?? allowedRadiusM}m
                    </p>
                  )}
              </div>
            </div>
          </div>
        )}

        {/* Primary Action */}
        <div className="mt-5 flex flex-col gap-2">
          <button
            type="button"
            disabled={
              Boolean(clockInBlockedReason) ||
              phase === "measuring" ||
              phase === "submitting"
            }
            onClick={handleMeasureAndCheck}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            {phase === "measuring" ? (
              <>
                <LocateFixed className="h-4 w-4 animate-pulse" />
                GPS 위치 정밀 측정 중…
              </>
            ) : phase === "submitting" ? (
              <>
                <CheckCircle2 className="h-4 w-4 animate-pulse" />
                서버 시각으로 저장 중…
              </>
            ) : (
              <>
                <LocateFixed className="h-4 w-4" />
                {action === "CLOCK_OUT"
                  ? "GPS 확인 후 퇴근 체크하기"
                  : "GPS 확인 후 출근 체크하기"}
              </>
            )}
          </button>
          <p className="text-center text-[11px] text-ink-muted">
            모든 출퇴근 시각은 기기 시계가 아닌 서버 기준 시각으로 기록됩니다.
          </p>
        </div>
      </div>
    </div>
  );
}
