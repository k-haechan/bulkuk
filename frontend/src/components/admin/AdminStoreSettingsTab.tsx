"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  AlertTriangle,
  LocateFixed,
  MapPin,
  RefreshCw,
  Save,
} from "lucide-react";
import { updateStoreSettingsAction } from "@/app/actions/staff";
import { runAction } from "@/lib/actions/run-action";
import { measureHighAccuracyGps } from "@/lib/gps/browser";

export interface AdminStoreSettingsData {
  latitude: number;
  longitude: number;
  allowedRadiusM: number;
}

/** `UNAVAILABLE`: 매장 행을 읽지 못해 저장된 좌표를 모르는 상태. 저장할 수 없다. */
export type AdminStoreSettingsState =
  | { status: "LOADED"; settings: AdminStoreSettingsData }
  | { status: "UNAVAILABLE" };

interface AdminStoreSettingsTabProps {
  state: AdminStoreSettingsState;
  onToast: (message: string) => void;
}

export function AdminStoreSettingsTab({
  state,
  onToast,
}: AdminStoreSettingsTabProps) {
  return state.status === "LOADED" ? (
    <StoreSettingsForm settings={state.settings} onToast={onToast} />
  ) : (
    <StoreSettingsUnavailable />
  );
}

function StoreSettingsUnavailable() {
  const router = useRouter();

  return (
    <section className="max-w-[720px] space-y-4 rounded-[15px] border border-border-line bg-bg-surface p-5 md:p-6">
      <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink-primary">
        <MapPin className="h-5 w-5 text-accent-amber" />
        매장 기준 좌표 및 GPS 허용 반경
      </h2>
      <div
        role="alert"
        className="rounded-[12px] border border-[#6b433b] bg-[#2e201d] p-4 text-[#f0b49f]"
      >
        <p className="flex items-start gap-2 text-sm font-bold">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          매장 좌표와 허용 반경을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.
        </p>
        <button
          type="button"
          onClick={() => router.refresh()}
          className="mt-3.5 inline-flex min-h-[44px] items-center gap-1.5 rounded-[9px] border border-[#454a40] bg-[#2a2e27] px-4 text-sm font-semibold text-ink-primary transition-colors hover:bg-[#34392f]"
        >
          <RefreshCw className="h-4 w-4" />
          다시 불러오기
        </button>
      </div>
    </section>
  );
}

function StoreSettingsForm({
  settings,
  onToast,
}: {
  settings: AdminStoreSettingsData;
  onToast: (message: string) => void;
}) {
  const router = useRouter();
  const [latitude, setLatitude] = useState(String(settings.latitude));
  const [longitude, setLongitude] = useState(String(settings.longitude));
  const [radiusM, setRadiusM] = useState<number>(
    Math.min(50, Math.max(30, Math.round(settings.allowedRadiusM))),
  );
  const [measuring, setMeasuring] = useState(false);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  async function handleMeasureCurrentLocation() {
    if (measuring || isPending) return;
    setErrorMsg(null);
    setMeasuring(true);
    const measured = await measureHighAccuracyGps(8000);
    setMeasuring(false);

    if (!measured.ok) {
      setErrorMsg(measured.message);
      return;
    }

    setLatitude(measured.fix.latitude.toFixed(6));
    setLongitude(measured.fix.longitude.toFixed(6));
    setGpsAccuracy(measured.fix.accuracy);
    onToast(
      `현재 위치를 불러왔어요 (정확도 ±${Math.round(measured.fix.accuracy)}m). 저장 버튼을 눌러 반영해 주세요.`,
    );
  }

  function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending || measuring) return;
    setErrorMsg(null);

    const parsedLat = Number(latitude);
    const parsedLng = Number(longitude);

    startTransition(async () => {
      const res = await runAction(() => updateStoreSettingsAction({
        latitude: parsedLat,
        longitude: parsedLng,
        allowedRadiusM: radiusM,
      }));

      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }

      onToast(`매장 기준 좌표와 허용 반경(${radiusM}m)을 저장했어요.`);
      router.refresh();
    });
  }

  return (
    <form
      onSubmit={handleSave}
      className="max-w-[720px] space-y-5 rounded-[15px] border border-border-line bg-bg-surface p-5 md:p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink-primary">
            <MapPin className="h-5 w-5 text-accent-amber" />
            매장 기준 좌표 및 GPS 허용 반경
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-ink-muted">
            송리단길 매장 입구·카운터 기준 좌표와 출퇴근 체크 허용 반경(30m ~
            50m, 기본 40m)을 설정합니다.
          </p>
        </div>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3 text-xs text-status-rose"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Current Coordinate Inputs */}
      <div className="space-y-3 rounded-[12px] border border-border-line bg-bg-elevated p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold text-ink-primary">
            매장 기준 좌표 (WGS84)
          </span>
          <button
            type="button"
            disabled={measuring || isPending}
            onClick={() => void handleMeasureCurrentLocation()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] border border-[#6b5732] bg-[#362c1c] px-3 text-xs font-bold text-[#ffd283] hover:bg-[#443722] disabled:opacity-45"
          >
            <LocateFixed
              className={`h-3.5 w-3.5 ${measuring ? "animate-pulse" : ""}`}
            />
            {measuring
              ? "현재 위치 측정 중…"
              : "현재 내 위치로 매장 좌표 설정"}
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-ink-muted">
              위도 (Latitude)
            </span>
            <input
              type="number"
              step="0.000001"
              required
              value={latitude}
              onChange={(e) => setLatitude(e.target.value)}
              className="min-h-[42px] w-full rounded-[8px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm tabular-nums text-ink-primary focus:border-accent-amber focus:outline-none"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-semibold text-ink-muted">
              경도 (Longitude)
            </span>
            <input
              type="number"
              step="0.000001"
              required
              value={longitude}
              onChange={(e) => setLongitude(e.target.value)}
              className="min-h-[42px] w-full rounded-[8px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm tabular-nums text-ink-primary focus:border-accent-amber focus:outline-none"
            />
          </label>
        </div>

        {gpsAccuracy !== null && (
          <p className="text-[11px] text-ink-muted tabular-nums">
            최근 측정 정확도: ±{Math.round(gpsAccuracy)}m
          </p>
        )}
      </div>

      {/* Allowed Radius Slider (30m ~ 50m, step 1) */}
      <div className="space-y-3 rounded-[12px] border border-border-line bg-bg-elevated p-4">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold text-ink-primary">
            GPS 허용 반경 (30m ~ 50m)
          </span>
          <span className="rounded-md bg-[#3c3324] px-2.5 py-1 text-sm font-extrabold tabular-nums text-accent-amber">
            {radiusM}m
          </span>
        </div>

        <input
          type="range"
          min={30}
          max={50}
          step={1}
          value={radiusM}
          onChange={(e) => setRadiusM(Number(e.target.value))}
          aria-label="GPS 허용 반경 슬라이더"
          className="h-2 w-full cursor-pointer accent-accent-amber"
        />

        <div className="flex justify-between text-[11px] tabular-nums text-ink-muted">
          <span>30m (엄격)</span>
          <span>40m (기본 권장)</span>
          <span>50m (실내 오차 보완)</span>
        </div>
      </div>

      <button
        type="submit"
        disabled={isPending || measuring}
        className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover disabled:opacity-45"
      >
        <Save className="h-4 w-4" />
        {isPending ? "저장 중…" : "허용 반경 및 매장 좌표 저장"}
      </button>
    </form>
  );
}
