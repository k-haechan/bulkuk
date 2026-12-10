"use client";

import { useState } from "react";
import {
  formatBusinessMinutes,
  formatMinuteRange,
  moveRangeThumb,
  resolveSliderAxis,
  SHIFT_TIME_STEP_MIN,
  type MinuteRange,
  type SliderAxis,
} from "@/lib/shifts/time-range";
import { formatDurationMinutes } from "@/lib/time/format";

/**
 * 근무 시간 슬라이더 (M1-B05·B06·S08, GitHub Issue #80).
 * 영업일 한 줄(낮 12:00 ~ 익일 06:00) 위에서 손잡이 2개로 출근·퇴근 시각을 고른다.
 * 손잡이는 30분 단위로 움직이지만, 값의 원본은 부모가 넘긴 `value`다. 손대지 않은
 * 손잡이의 값(예: 23:10)은 바뀌지 않는다.
 */

const TICK_EVERY_MIN = 180;
const KEY_STEPS: Record<string, number> = {
  ArrowLeft: -SHIFT_TIME_STEP_MIN,
  ArrowDown: -SHIFT_TIME_STEP_MIN,
  ArrowRight: SHIFT_TIME_STEP_MIN,
  ArrowUp: SHIFT_TIME_STEP_MIN,
  PageDown: -60,
  PageUp: 60,
};

interface ShiftTimeRangeSliderProps {
  label: string;
  startLabel: string;
  endLabel: string;
  value: MinuteRange;
  onChange: (next: MinuteRange) => void;
  disabled?: boolean;
}

function widen(current: SliderAxis, needed: SliderAxis): SliderAxis {
  return {
    minMin: Math.min(current.minMin, needed.minMin),
    maxMin: Math.max(current.maxMin, needed.maxMin),
  };
}

export function ShiftTimeRangeSlider({
  label,
  startLabel,
  endLabel,
  value,
  onChange,
  disabled = false,
}: ShiftTimeRangeSliderProps) {
  // 축은 넓어지기만 한다. 끄는 도중에 축이 줄어들면 손잡이가 손가락 밑에서 달아난다.
  const [axis, setAxis] = useState<SliderAxis>(() => resolveSliderAxis(value));
  const needed = resolveSliderAxis(value);
  if (needed.minMin < axis.minMin || needed.maxMin > axis.maxMin) {
    setAxis(widen(axis, needed));
  }

  const span = axis.maxMin - axis.minMin;
  const pct = (minutes: number) =>
    ((Math.min(Math.max(minutes, axis.minMin), axis.maxMin) - axis.minMin) / span) *
    100;

  const ticks: number[] = [];
  for (
    let m = Math.ceil(axis.minMin / TICK_EVERY_MIN) * TICK_EVERY_MIN;
    m <= axis.maxMin;
    m += TICK_EVERY_MIN
  ) {
    ticks.push(m);
  }

  function move(thumb: "start" | "end", rawMinutes: number) {
    const next = moveRangeThumb(value, thumb, rawMinutes, axis);
    if (next.startMin !== value.startMin || next.endMin !== value.endMin) {
      onChange(next);
    }
  }

  function handleKeyDown(
    thumb: "start" | "end",
    e: React.KeyboardEvent<HTMLInputElement>,
  ) {
    const delta = KEY_STEPS[e.key];
    if (delta === undefined) return;
    // 입력의 step은 1분(손잡이 위치를 값 그대로 그리려고)이라 방향키는 직접 30분씩 옮긴다.
    e.preventDefault();
    move(thumb, (thumb === "start" ? value.startMin : value.endMin) + delta);
  }

  // 두 손잡이가 겹쳤을 때: 오른쪽 절반에서는 출근 손잡이를 위에 둬야 왼쪽으로 끌어 풀 수 있다.
  const startOnTop = value.startMin - axis.minMin > span / 2;

  return (
    <div role="group" aria-label={label} className="space-y-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <span className="text-xs font-semibold text-ink-primary">{label}</span>
        <span className="flex items-baseline gap-1.5">
          <span className="text-sm font-extrabold tabular-nums text-accent-amber">
            {formatMinuteRange(value)}
          </span>
          <span className="text-[11px] tabular-nums text-ink-muted">
            {formatDurationMinutes(value.endMin - value.startMin)}
          </span>
        </span>
      </div>

      <div className="dual-range">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-[14px] top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[#33362f]"
        >
          <div
            className="absolute inset-y-0 rounded-full bg-accent-amber"
            style={{
              left: `${pct(value.startMin)}%`,
              width: `${Math.max(pct(value.endMin) - pct(value.startMin), 0)}%`,
            }}
          />
        </div>
        <input
          type="range"
          min={axis.minMin}
          max={axis.maxMin}
          step={1}
          value={value.startMin}
          disabled={disabled}
          aria-label={startLabel}
          aria-valuetext={formatBusinessMinutes(value.startMin)}
          onChange={(e) => move("start", Number(e.target.value))}
          onKeyDown={(e) => handleKeyDown("start", e)}
          style={{ zIndex: startOnTop ? 2 : 1 }}
        />
        <input
          type="range"
          min={axis.minMin}
          max={axis.maxMin}
          step={1}
          value={value.endMin}
          disabled={disabled}
          aria-label={endLabel}
          aria-valuetext={formatBusinessMinutes(value.endMin)}
          onChange={(e) => move("end", Number(e.target.value))}
          onKeyDown={(e) => handleKeyDown("end", e)}
          style={{ zIndex: startOnTop ? 1 : 2 }}
        />
      </div>

      <div
        aria-hidden="true"
        data-testid="shift-time-ticks"
        className="relative mx-[14px] h-3.5 text-[10px] tabular-nums text-ink-muted"
      >
        {ticks.map((m) => (
          <span
            key={m}
            className="absolute top-0 -translate-x-1/2"
            style={{ left: `${pct(m)}%` }}
          >
            {String(Math.floor(m / 60) % 24).padStart(2, "0")}
          </span>
        ))}
      </div>
    </div>
  );
}
