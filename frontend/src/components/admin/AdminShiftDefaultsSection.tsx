"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AlertTriangle, CalendarClock, RefreshCw, Save } from "lucide-react";
import { updateDefaultShiftHoursAction } from "@/app/actions/staff";
import { ShiftTimeRangeSlider } from "@/components/shifts/ShiftTimeRangeSlider";
import { runAction } from "@/lib/actions/run-action";
import {
  formatMinuteRange,
  type MinuteRange,
  type ShiftTimeDefaults,
} from "@/lib/shifts/time-range";

/** `UNAVAILABLE`: 저장된 값을 읽지 못한 상태. 모르는 값을 덮어쓰지 않도록 저장을 막는다. */
export type AdminShiftDefaultsState =
  | { status: "LOADED"; defaults: ShiftTimeDefaults }
  | { status: "UNAVAILABLE" };

interface AdminShiftDefaultsSectionProps {
  state: AdminShiftDefaultsState;
  onToast: (message: string) => void;
}

const HEADING = "기본 근무 시간";

export function AdminShiftDefaultsSection({
  state,
  onToast,
}: AdminShiftDefaultsSectionProps) {
  return state.status === "LOADED" ? (
    <ShiftDefaultsForm defaults={state.defaults} onToast={onToast} />
  ) : (
    <ShiftDefaultsUnavailable />
  );
}

function SectionHeading() {
  return (
    <div>
      <h2 className="flex items-center gap-2 text-lg font-extrabold text-ink-primary">
        <CalendarClock className="h-5 w-5 text-accent-amber" />
        {HEADING}
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-ink-muted">
        근무 일정을 등록하거나 출퇴근 기록을 직접 기입할 때 미리 놓이는
        시간이에요. 등록 화면에서 일정마다 바꿀 수 있고, 이미 등록한 일정은
        바뀌지 않아요.
      </p>
    </div>
  );
}

function ShiftDefaultsUnavailable() {
  const router = useRouter();

  return (
    <section className="max-w-[720px] space-y-4 rounded-[15px] border border-border-line bg-bg-surface p-5 md:p-6">
      <SectionHeading />
      <div
        role="alert"
        className="rounded-[12px] border border-[#6b433b] bg-[#2e201d] p-4 text-[#f0b49f]"
      >
        <p className="flex items-start gap-2 text-sm font-bold">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          기본 근무 시간을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.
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

function ShiftDefaultsForm({
  defaults,
  onToast,
}: {
  defaults: ShiftTimeDefaults;
  onToast: (message: string) => void;
}) {
  const router = useRouter();
  const [weekday, setWeekday] = useState<MinuteRange>(defaults.weekday);
  const [weekend, setWeekend] = useState<MinuteRange>(defaults.weekend);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending) return;
    setErrorMsg(null);

    startTransition(async () => {
      const res = await runAction(() =>
        updateDefaultShiftHoursAction({ weekday, weekend }),
      );

      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }

      onToast(
        `기본 근무 시간을 저장했어요. 평일 ${formatMinuteRange(weekday)}, 주말 ${formatMinuteRange(weekend)}`,
      );
      router.refresh();
    });
  }

  return (
    <form
      onSubmit={handleSave}
      className="max-w-[720px] space-y-5 rounded-[15px] border border-border-line bg-bg-surface p-5 md:p-6"
    >
      <SectionHeading />

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3 text-xs text-status-rose"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="rounded-[12px] border border-border-line bg-bg-elevated p-4">
        <ShiftTimeRangeSlider
          label="평일 (월~금)"
          startLabel="평일 출근 예정 시각"
          endLabel="평일 퇴근 예정 시각"
          value={weekday}
          onChange={setWeekday}
          disabled={isPending}
        />
      </div>

      <div className="rounded-[12px] border border-border-line bg-bg-elevated p-4">
        <ShiftTimeRangeSlider
          label="주말 (토·일)"
          startLabel="주말 출근 예정 시각"
          endLabel="주말 퇴근 예정 시각"
          value={weekend}
          onChange={setWeekend}
          disabled={isPending}
        />
      </div>

      <button
        type="submit"
        disabled={isPending}
        className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover disabled:opacity-45"
      >
        <Save className="h-4 w-4" />
        {isPending ? "저장 중…" : "기본 근무 시간 저장"}
      </button>
    </form>
  );
}
