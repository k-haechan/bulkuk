"use client";

import { Fragment, useMemo } from "react";
import { CalendarDays, Lock, Pencil, Trash2 } from "lucide-react";
import { formatAvatarInitials } from "@/lib/format/avatar";
import {
  buildDayEntries,
  computeTimelineRange,
  DAY_STATUS_LABEL,
  formatKstRange,
  isDayOver,
  resolveDayStatus,
  timelineBar,
  timelineHourTicks,
  type DayAttendanceInput,
  type DayEntry,
  type DayEntryKind,
  type DayOperation,
  type DayStatus,
  type TimelineRange,
} from "@/lib/shifts/day-records";
import { formatBusinessDateKr, formatKstTime } from "@/lib/time/format";
import type { ShiftItemData } from "./ShiftsClient";

/**
 * 근무표 주간 캘린더 (M1-S06, GitHub Issue #74).
 * 모바일은 하루 한 줄(프로필 + 근무시간), 데스크탑은 7칸(프로필 + 이름 + 근무시간)이고
 * 선택한 날의 상세보기(타임라인)는 그 자리에서 펼친다. DOM은 한 벌이며 배치만 CSS로 바꾼다.
 */

const WEEKDAY_LABELS = ["월", "화", "수", "목", "금", "토", "일"];

const STATUS_TONE: Record<DayStatus, string> = {
  CLOSED: "text-[#c7b8ff]",
  UNCLOSED: "text-status-rose",
  NO_OPEN: "text-status-rose",
  OPEN: "text-status-green",
  TODAY: "text-accent-amber",
  UPCOMING: "text-ink-muted",
  UNKNOWN: "text-ink-muted",
};

const DAY_NOTE: Partial<Record<DayStatus, string>> = {
  NO_OPEN: "이 영업일은 매장 오픈 기록이 없습니다.",
  UNCLOSED: "이 영업일은 아직 마감하지 않았습니다.",
  UNKNOWN: "영업일 상태를 불러오지 못했습니다.",
};

/** 실제 출퇴근 기록이 있는 항목만 채운 프로필로, 나머지는 점선 프로필로 그린다. */
const RECORDED_KINDS: ReadonlySet<DayEntryKind> = new Set([
  "WORKED",
  "WORKING",
  "MISSING_CLOCK_OUT",
]);

const ENTRY_TONE: Record<DayEntryKind, string> = {
  WORKED: "text-ink-primary",
  WORKING: "text-status-green",
  MISSING_CLOCK_OUT: "text-status-rose",
  NO_RECORD: "text-status-rose",
  ABSENT: "text-status-rose",
  SCHEDULED: "text-ink-muted",
};

interface WeekRecordsCalendarProps {
  weekDates: string[];
  todayBusinessDate: string;
  selectedDate: string;
  onSelectDate: (businessDate: string) => void;
  shiftsByDate: Map<string, ShiftItemData[]>;
  attendances: DayAttendanceInput[];
  /** 출퇴근 기록 조회에 실패했으면 `false`. */
  attendancesLoaded: boolean;
  operations: DayOperation[];
  operationsLoaded: boolean;
  lockedMonths: Set<string>;
  isAdmin: boolean;
  isPending: boolean;
  eligibleShiftIds: Set<string>;
  onRequestChange: (shiftId: string) => void;
  onEditShift: (shift: ShiftItemData) => void;
  onDeleteShift: (shift: ShiftItemData) => void;
}

interface DayView {
  businessDate: string;
  weekdayLabel: string;
  status: DayStatus;
  operation: DayOperation | null;
  entries: DayEntry[];
  shiftsById: Map<string, ShiftItemData>;
}

function Avatar({ name, recorded }: { name: string; recorded: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-[9px] font-extrabold ${
        recorded
          ? "bg-[#514431] text-[#e8cea0]"
          : "border border-dashed border-ink-muted/70 text-ink-muted"
      }`}
    >
      {formatAvatarInitials(name)}
    </span>
  );
}

function describeEntry(entry: DayEntry): string {
  const parts: string[] = [];
  if (entry.kind !== "SCHEDULED") parts.push(entry.label);
  if (entry.scheduledStartAt && entry.scheduledEndAt) {
    parts.push(
      `예정 ${formatKstRange(entry.scheduledStartAt, entry.scheduledEndAt)}`,
    );
  } else {
    parts.push("근무 일정 없음");
  }
  if (entry.breakMinutes && entry.breakMinutes > 0) {
    parts.push(`휴게 ${entry.breakMinutes}분`);
  }
  return parts.join(" · ");
}

function describeOperation(operation: DayOperation, status: DayStatus): string {
  const opened = `오픈 ${formatKstTime(operation.openedAt)}`;
  if (operation.closedAt) {
    return `${opened} · 마감 ${formatKstTime(operation.closedAt)}`;
  }
  return `${opened} · ${status === "UNCLOSED" ? "미마감" : "영업 중"}`;
}

function TimelineTrack({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative h-[22px] rounded-[5px] bg-[#262923]">{children}</div>
  );
}

function barStyle(range: TimelineRange, startIso: string, endIso: string | null) {
  const { leftPct, widthPct } = timelineBar(range, startIso, endIso);
  return { left: `${leftPct}%`, width: `${widthPct}%` };
}

export function WeekRecordsCalendar({
  weekDates,
  todayBusinessDate,
  selectedDate,
  onSelectDate,
  shiftsByDate,
  attendances,
  attendancesLoaded,
  operations,
  operationsLoaded,
  lockedMonths,
  isAdmin,
  isPending,
  eligibleShiftIds,
  onRequestChange,
  onEditShift,
  onDeleteShift,
}: WeekRecordsCalendarProps) {
  const days = useMemo<DayView[]>(() => {
    const operationByDate = new Map(
      operations.map((op) => [op.businessDate, op] as const),
    );
    return weekDates.map((businessDate, idx) => {
      const operation = operationByDate.get(businessDate) ?? null;
      const status = resolveDayStatus({
        businessDate,
        todayBusinessDate,
        operation,
        operationsLoaded,
      });
      const dayShifts = shiftsByDate.get(businessDate) ?? [];
      return {
        businessDate,
        weekdayLabel: WEEKDAY_LABELS[idx] ?? "",
        status,
        operation,
        entries: buildDayEntries({
          businessDate,
          todayBusinessDate,
          dayStatus: status,
          shifts: dayShifts,
          attendances,
          attendancesLoaded,
        }),
        shiftsById: new Map(dayShifts.map((s) => [s.id, s] as const)),
      };
    });
  }, [
    weekDates,
    todayBusinessDate,
    shiftsByDate,
    attendances,
    attendancesLoaded,
    operations,
    operationsLoaded,
  ]);

  return (
    <ul className="mt-4 grid grid-cols-1 gap-1.5 md:grid-cols-7">
      {days.map((day) => {
        const isSelected = day.businessDate === selectedDate;
        const isToday = day.businessDate === todayBusinessDate;
        const statusLabel =
          day.status === "UPCOMING" && day.entries.length === 0
            ? ""
            : DAY_STATUS_LABEL[day.status];
        return (
          <Fragment key={day.businessDate}>
            <li className="min-w-0">
              <button
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectDate(day.businessDate)}
                className={`grid w-full grid-cols-[46px_minmax(0,1fr)] items-center gap-2.5 rounded-[10px] border px-2 py-2.5 text-left transition-colors md:flex md:h-full md:flex-col md:items-stretch md:gap-2 md:p-2.5 ${
                  isSelected
                    ? "border-accent-amber bg-[#362e1e]"
                    : isToday
                      ? "border-[#5a5138] bg-bg-elevated"
                      : "border-border-line bg-bg-elevated hover:border-[#4a4e44]"
                }`}
              >
                <span className="flex flex-col items-center gap-0.5 md:flex-row md:items-baseline md:gap-1.5">
                  <span className="text-[10px] font-semibold text-ink-muted">
                    {day.weekdayLabel}
                  </span>{" "}
                  <span className="text-sm font-extrabold tabular-nums text-ink-primary">
                    {Number(day.businessDate.slice(8, 10))}
                  </span>{" "}
                  {statusLabel && (
                    <span
                      className={`inline-flex items-center gap-0.5 whitespace-nowrap text-[9px] font-bold md:ml-auto md:text-[10px] ${STATUS_TONE[day.status]}`}
                    >
                      {day.status === "CLOSED" && (
                        <Lock aria-hidden="true" className="h-2.5 w-2.5" />
                      )}
                      <span>{statusLabel}</span>
                    </span>
                  )}
                </span>{" "}
                <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 md:flex-col md:items-stretch md:gap-y-2">
                  {day.entries.length === 0 ? (
                    <span className="text-[11px] text-ink-muted/70">
                      {!isDayOver(day.businessDate, todayBusinessDate, day.status)
                        ? "근무 일정 없음"
                        : attendancesLoaded
                          ? "근무 기록 없음"
                          : "기록을 불러오지 못함"}
                    </span>
                  ) : (
                    day.entries.map((entry) => (
                      <span
                        key={entry.key}
                        className="inline-flex min-w-0 items-center gap-1.5"
                      >
                        <Avatar
                          name={entry.staffName}
                          recorded={RECORDED_KINDS.has(entry.kind)}
                        />
                        <span className="flex min-w-0 flex-col leading-tight">
                          <span className="hidden truncate text-[11px] font-bold text-ink-primary md:block">
                            {entry.staffName}
                          </span>{" "}
                          <span
                            className={`whitespace-nowrap text-[11px] tabular-nums md:text-[10.5px] ${ENTRY_TONE[entry.kind]}`}
                          >
                            {entry.label}
                          </span>
                        </span>
                      </span>
                    ))
                  )}
                </span>
              </button>
            </li>

            {isSelected && (
              <li className="min-w-0 md:order-last md:col-span-7">
                <DayDetail
                  day={day}
                  todayBusinessDate={todayBusinessDate}
                  attendancesLoaded={attendancesLoaded}
                  isPayrollLocked={lockedMonths.has(day.businessDate.slice(0, 7))}
                  isAdmin={isAdmin}
                  isPending={isPending}
                  eligibleShiftIds={eligibleShiftIds}
                  onRequestChange={onRequestChange}
                  onEditShift={onEditShift}
                  onDeleteShift={onDeleteShift}
                />
              </li>
            )}
          </Fragment>
        );
      })}
    </ul>
  );
}

interface DayDetailProps {
  day: DayView;
  todayBusinessDate: string;
  attendancesLoaded: boolean;
  isPayrollLocked: boolean;
  isAdmin: boolean;
  isPending: boolean;
  eligibleShiftIds: Set<string>;
  onRequestChange: (shiftId: string) => void;
  onEditShift: (shift: ShiftItemData) => void;
  onDeleteShift: (shift: ShiftItemData) => void;
}

function DayDetail({
  day,
  todayBusinessDate,
  attendancesLoaded,
  isPayrollLocked,
  isAdmin,
  isPending,
  eligibleShiftIds,
  onRequestChange,
  onEditShift,
  onDeleteShift,
}: DayDetailProps) {
  const over = isDayOver(day.businessDate, todayBusinessDate, day.status);
  const note = DAY_NOTE[day.status];
  // 앞날에는 출퇴근 기록이 없으므로 오늘·지난 날에만 알린다.
  const attendanceNote =
    !attendancesLoaded && day.businessDate <= todayBusinessDate
      ? "출퇴근 기록을 불러오지 못했습니다."
      : null;
  const range = computeTimelineRange([
    day.operation?.openedAt,
    day.operation?.closedAt,
    ...day.entries.flatMap((e) => [
      e.scheduledStartAt,
      e.scheduledEndAt,
      e.clockInAt,
      e.clockOutAt,
    ]),
  ]);
  const ticks = range ? timelineHourTicks(range) : [];

  return (
    <section className="rounded-[12px] border border-border-line bg-bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-accent-amber" />
          <h2 className="text-base font-extrabold text-ink-primary">
            {formatBusinessDateKr(day.businessDate)}{" "}
            {over ? "근무 기록" : "근무 예정자"}
          </h2>
        </div>
        {day.status === "CLOSED" ? (
          <span className="inline-flex items-center gap-1 rounded-md bg-[#312b47] px-2.5 py-1 text-[11px] font-bold text-[#c7b8ff]">
            <Lock className="h-3 w-3" />
            마감 완료 · 일정 수정 불가
          </span>
        ) : isPayrollLocked ? (
          <span className="inline-flex items-center gap-1 rounded-md bg-[#46332f] px-2.5 py-1 text-[11px] font-bold text-status-rose">
            <Lock className="h-3 w-3" />
            급여 확정 월 · 수정 불가
          </span>
        ) : null}
      </div>

      {note && (
        <p className="mt-3 rounded-[9px] border border-[#6b433b] bg-[#2e201d] px-3 py-2 text-xs font-semibold text-[#f0b49f]">
          {note}
        </p>
      )}

      {attendanceNote && (
        <p className="mt-3 rounded-[9px] border border-[#6b433b] bg-[#2e201d] px-3 py-2 text-xs font-semibold text-[#f0b49f]">
          {attendanceNote}
        </p>
      )}

      {day.entries.length === 0 && !day.operation ? (
        <p className="mt-4 rounded-[11px] border border-border-line bg-bg-elevated p-5 text-center text-xs text-ink-muted">
          {over && attendancesLoaded
            ? "이 영업일에 근무 일정과 출근 기록이 없어요."
            : "이 영업일에 배정된 근무 일정이 없어요."}
        </p>
      ) : (
        <div className="mt-4">
          {range && (
            <div
              aria-hidden="true"
              className="relative ml-[78px] h-4 border-b border-border-line"
            >
              {ticks.map((tick) => (
                <span
                  key={tick.leftPct}
                  className="absolute top-0 text-[9px] tabular-nums text-ink-muted"
                  style={{ left: `${tick.leftPct}%` }}
                >
                  {tick.label}
                </span>
              ))}
            </div>
          )}

          <ul className="mt-2 space-y-3">
            {day.operation && (
              <li>
                <div className="grid grid-cols-[70px_minmax(0,1fr)] items-center gap-2">
                  <span className="text-[11px] font-bold text-accent-amber">
                    매장 영업
                  </span>
                  {range && (
                    <TimelineTrack>
                      <span
                        className={`absolute top-2 h-1.5 rounded-full bg-accent-amber ${
                          day.operation.closedAt ? "" : "opacity-60"
                        }`}
                        style={barStyle(
                          range,
                          day.operation.openedAt,
                          day.operation.closedAt,
                        )}
                      />
                    </TimelineTrack>
                  )}
                </div>
                <p className="mt-1 pl-[78px] text-[11px] tabular-nums text-ink-muted">
                  {describeOperation(day.operation, day.status)}
                </p>
              </li>
            )}

            {day.entries.map((entry) => {
              const shift = entry.shiftId
                ? (day.shiftsById.get(entry.shiftId) ?? null)
                : null;
              const recorded = RECORDED_KINDS.has(entry.kind);
              return (
                <li key={entry.key}>
                  <div className="grid grid-cols-[70px_minmax(0,1fr)] items-center gap-2">
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Avatar name={entry.staffName} recorded={recorded} />
                      <span className="truncate text-[11px] font-bold text-ink-primary">
                        {entry.staffName}
                      </span>
                    </span>
                    {range && (
                      <TimelineTrack>
                        {entry.scheduledStartAt && entry.scheduledEndAt && (
                          <span
                            className="absolute top-1 h-3.5 rounded-[4px] border border-dashed border-ink-muted/70"
                            style={barStyle(
                              range,
                              entry.scheduledStartAt,
                              entry.scheduledEndAt,
                            )}
                          />
                        )}
                        {recorded && entry.clockInAt && (
                          <span
                            className={`absolute top-1 h-3.5 rounded-[4px] ${
                              entry.clockOutAt
                                ? "bg-status-green/85"
                                : "bg-gradient-to-r from-status-green/85 to-status-green/10"
                            }`}
                            style={barStyle(
                              range,
                              entry.clockInAt,
                              entry.clockOutAt,
                            )}
                          />
                        )}
                      </TimelineTrack>
                    )}
                  </div>

                  <div className="mt-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 pl-[78px]">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <p
                        className={`text-[11px] tabular-nums ${
                          recorded ? "text-ink-muted" : ENTRY_TONE[entry.kind]
                        }`}
                      >
                        {describeEntry(entry)}
                      </p>
                      {shift &&
                        (shift.isOpenShift ? (
                          <span className="rounded bg-[#473b25] px-2 py-0.5 text-[10px] font-bold text-status-gold">
                            오픈 권한
                          </span>
                        ) : (
                          <span className="rounded bg-[#33362f] px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
                            일반 근무
                          </span>
                        ))}
                      {entry.isAdjusted && (
                        <span className="rounded bg-[#3c3324] px-2 py-0.5 text-[10px] font-bold text-[#ffd283]">
                          보정
                        </span>
                      )}
                      {shift?.requestStatus === "PENDING" && (
                        <span className="rounded bg-[#3c3324] px-2 py-0.5 text-[10px] font-bold text-[#ffd283]">
                          변경 결재 대기
                        </span>
                      )}
                    </div>

                    {shift && (
                      <div className="flex items-center gap-1.5">
                        {eligibleShiftIds.has(shift.id) && (
                          <button
                            type="button"
                            onClick={() => onRequestChange(shift.id)}
                            className="min-h-[34px] rounded-[8px] border border-[#454a40] bg-[#2a2e27] px-2.5 text-[11px] font-bold text-accent-amber hover:bg-[#34392f]"
                          >
                            대타·변경
                          </button>
                        )}
                        {isAdmin &&
                          !shift.isDateClosed &&
                          !shift.isPayrollLocked && (
                            <>
                              <button
                                type="button"
                                onClick={() => onEditShift(shift)}
                                aria-label="일정 수정"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#454a40] bg-[#2a2e27] text-ink-muted hover:text-ink-primary"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={shift.hasAttendance || isPending}
                                onClick={() => onDeleteShift(shift)}
                                aria-label="일정 삭제"
                                title={
                                  shift.hasAttendance
                                    ? "이미 출근 기록이 있는 일정은 삭제할 수 없습니다."
                                    : "일정 삭제"
                                }
                                className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#6b433b] bg-[#2e201d] text-status-rose disabled:cursor-not-allowed disabled:opacity-35"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          {range && (
            <p className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-ink-muted">
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-1.5 w-4 rounded-full bg-accent-amber" />
                매장 영업
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-4 rounded-[3px] bg-status-green/85" />
                실제 출퇴근
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="inline-block h-2 w-4 rounded-[3px] border border-dashed border-ink-muted/70" />
                예정
              </span>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
