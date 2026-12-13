"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardCheck,
  Clock,
  LocateFixed,
  Lock,
  Moon,
  Sun,
  UserCheck,
} from "lucide-react";
import { openStoreAction } from "@/app/actions/operations";
import { runAction } from "@/lib/actions/run-action";
import {
  AttendanceSheet,
  type ActiveAttendanceSummary,
} from "@/components/attendance/AttendanceSheet";
import {
  AdjustAttendanceSheet,
  type AdjustAttendanceTarget,
} from "@/components/operations/AdjustAttendanceSheet";
import {
  HandoverPaperCard,
  type HandoverMemoData,
} from "@/components/operations/HandoverPaperCard";
import type { ShiftTimeDefaults } from "@/lib/shifts/time-range";
import type { UserRole } from "@/types/auth";
import {
  HIGH_ACCURACY_GPS_THRESHOLD_M,
  measureHighAccuracyGps,
  type BrowserGpsFix,
} from "@/lib/gps/browser";
import {
  formatBusinessDateKr,
  formatKstDateTime,
  formatKstTime,
} from "@/lib/time/format";

export interface ChecklistSnapshotItem {
  manual_id: string;
  title: string;
  is_required: boolean;
  checked: boolean;
}

export interface OperationManualItem {
  id: string;
  title: string;
  content: string;
  isRequired: boolean;
  displayOrder: number;
}

export interface TodayOperationData {
  id: string;
  businessDate: string;
  status: "OPENED" | "CLOSED";
  openedAt: string;
  openedByName: string;
  openChecklistSnapshot: ChecklistSnapshotItem[];
  closedAt: string | null;
  closedByName: string | null;
  closeChecklistSnapshot: ChecklistSnapshotItem[] | null;
  closingHandoverMemo: string | null;
  noHandoverIssue: boolean;
}

export interface TodayShiftEntry {
  id: string;
  profileId: string;
  staffName: string;
  role: UserRole;
  scheduledStartAt: string;
  scheduledEndAt: string;
  isOpenShift: boolean;
  isAbsent: boolean;
  clockInAt: string | null;
  clockOutAt: string | null;
}

export interface UnlinkedAttendanceItem {
  id: string;
  profileId: string;
  staffName: string;
  businessDate: string;
  clockInAt: string | null;
  clockOutAt: string | null;
  payType: "HOURLY" | "MONTHLY";
  defaultBreakMinutes: number;
  isPayrollLocked: boolean;
}

/** 오픈 없는 날 미근무(VOID)로 확인한 근태. 실제 근무로 되돌릴 수 있다 (#64). */
export interface VoidedAttendanceItem extends UnlinkedAttendanceItem {
  breakMinutes: number | null;
  /** 미근무로 확인할 때 남긴 사유와 확인한 사람. */
  voidReason: string | null;
  voidedByName: string | null;
}

/** 미근무로 확인한 출근 기록 목록의 조회 상태. 조회 실패는 빈 목록과 구분한다. */
export type VoidedListState =
  | {
      status: "loaded";
      /** 전체 건수(모든 페이지). */
      total: number;
      page: number;
      pageCount: number;
      initiallyOpen: boolean;
    }
  | { status: "failed" };

function voidedPageHref(page: number): string {
  return `/operations?voidPage=${page}`;
}

interface OperationsClientProps {
  role: UserRole;
  storeName: string;
  allowedRadiusM: number;
  currentBusinessDate: string;
  prevUnclosedDate: string | null;
  prevHandover: HandoverMemoData | null;
  todayOp: TodayOperationData | null;
  openManuals: OperationManualItem[];
  todayShifts: TodayShiftEntry[];
  myAttendance: ActiveAttendanceSummary | null;
  hasClockedInToday: boolean;
  unlinkedNoOpenAttendances: UnlinkedAttendanceItem[];
  /**
   * 미연결 출근 기록 목록을 믿고 그릴 수 없다(목록 조회 실패, 또는 사장 제외·급여 확정 잠금에
   * 쓰는 조회 실패). 이때는 보정 버튼이 있는 목록 대신 다시 불러오기 안내를 보여 준다.
   */
  unlinkedListFailed: boolean;
  voidedNoOpenAttendances: VoidedAttendanceItem[];
  voidedList: VoidedListState;
  /** 근태 보정 창에 채워 둘 매장 기본 근무 시간(#47). */
  shiftTimeDefaults: ShiftTimeDefaults;
}

export function OperationsClient({
  role,
  storeName,
  allowedRadiusM,
  currentBusinessDate,
  prevUnclosedDate,
  prevHandover,
  todayOp,
  openManuals,
  todayShifts,
  myAttendance,
  hasClockedInToday,
  unlinkedNoOpenAttendances,
  unlinkedListFailed,
  voidedNoOpenAttendances,
  voidedList,
  shiftTimeDefaults,
}: OperationsClientProps) {
  const router = useRouter();
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  const [expandedManualIds, setExpandedManualIds] = useState<
    Record<string, boolean>
  >({});
  const [prevHandoverConfirmed, setPrevHandoverConfirmed] = useState(false);
  const [showAttendanceSheet, setShowAttendanceSheet] = useState(false);
  const [adjustTarget, setAdjustTarget] =
    useState<AdjustAttendanceTarget | null>(null);
  const [gpsPhase, setGpsPhase] = useState<"idle" | "measuring" | "low_accuracy">(
    "idle",
  );
  const [pendingOwnerFix, setPendingOwnerFix] = useState<BrowserGpsFix | null>(
    null,
  );
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const isAdmin = role === "OWNER" || role === "MANAGER";
  const requiredManuals = openManuals.filter((m) => m.isRequired);
  const missingRequiredCount = requiredManuals.filter(
    (m) => !checkedMap[m.id],
  ).length;

  function showToast(message: string) {
    setToast(message);
    router.refresh();
  }

  function submitOpen(ownerGps: BrowserGpsFix | null) {
    setErrorMsg(null);
    setPendingOwnerFix(null);
    setGpsPhase("idle");

    const checklist = openManuals.map((m) => ({
      manual_id: m.id,
      checked: Boolean(checkedMap[m.id]),
    }));

    startTransition(async () => {
      const res = await runAction(() => openStoreAction({
        prevHandoverConfirmed,
        checklist,
        gps: ownerGps
          ? { latitude: ownerGps.latitude, longitude: ownerGps.longitude }
          : null,
      }));

      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }

      showToast(
        res.linkedAttendanceCount > 0
          ? `매장을 오픈했어요. 오픈 전 출근 ${res.linkedAttendanceCount}건이 자동 귀속되었습니다.`
          : "매장을 오픈했어요.",
      );
    });
  }

  async function handleOpenClick() {
    if (isPending || gpsPhase === "measuring") return;
    setErrorMsg(null);

    if (role === "OWNER" && !hasClockedInToday) {
      setGpsPhase("measuring");
      const measured = await measureHighAccuracyGps(8000);
      if (!measured.ok) {
        setGpsPhase("idle");
        setErrorMsg(measured.message);
        return;
      }
      if (measured.fix.accuracy > HIGH_ACCURACY_GPS_THRESHOLD_M) {
        setPendingOwnerFix(measured.fix);
        setGpsPhase("low_accuracy");
        return;
      }
      submitOpen(measured.fix);
      return;
    }

    submitOpen(null);
  }

  function toggleManualExpand(id: string) {
    setExpandedManualIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  const openSnapshot = todayOp?.openChecklistSnapshot ?? [];
  const openCheckedCount = openSnapshot.filter((item) => item.checked).length;
  const closeSnapshot = todayOp?.closeChecklistSnapshot ?? [];
  const closeCheckedCount = closeSnapshot.filter((item) => item.checked).length;

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-5 pb-10">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-accent-amber">
            {storeName} · {formatBusinessDateKr(currentBusinessDate)}
          </p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink-primary">
            오픈 · 마감
          </h1>
        </div>

        <div className="flex items-center gap-2">
          {todayOp?.status === "OPENED" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#2e4033] px-3 py-1 text-xs font-bold text-status-green">
              <Sun className="h-3.5 w-3.5" />
              영업 중 · {formatKstTime(todayOp.openedAt)} 오픈
            </span>
          ) : todayOp?.status === "CLOSED" ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#312b47] px-3 py-1 text-xs font-bold text-[#c7b8ff]">
              <Moon className="h-3.5 w-3.5" />
              마감 완료
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#33362f] px-3 py-1 text-xs font-bold text-ink-muted">
              <Clock className="h-3.5 w-3.5" />
              오픈 전
            </span>
          )}
        </div>
      </header>

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-[12px] border border-[#3d6347] bg-[#1e2d22] px-4 py-3 text-sm font-medium text-status-green"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{toast}</span>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-xs text-ink-muted hover:text-ink-primary"
          >
            닫기
          </button>
        </div>
      )}

      {/* Previous Business Day Unclosed Warning */}
      {prevUnclosedDate && (
        <section
          role="alert"
          className="rounded-[15px] border border-[#805c34] bg-[#2c2317] p-5"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-status-gold" />
            <div className="flex-1 space-y-2">
              <h2 className="text-base font-extrabold text-status-gold">
                이전 영업일({formatBusinessDateKr(prevUnclosedDate)})이 아직 마감되지 않았습니다
              </h2>
              <p className="text-xs leading-relaxed text-ink-muted">
                새 영업일 오픈과 신규 출근 체크는 이전 영업일 마감이 완료된 뒤
                진행할 수 있습니다.
              </p>
              {isAdmin ? (
                <div className="pt-1">
                  <Link
                    href="/operations/close"
                    className="inline-flex min-h-[44px] items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover"
                  >
                    이전 영업일 마감하러 가기
                  </Link>
                </div>
              ) : (
                <p className="text-xs font-semibold text-ink-primary">
                  사장 또는 매니저에게 이전 영업일 마감을 요청해 주세요.
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {/* STATE 1: BEFORE OPEN */}
      {!prevUnclosedDate && !todayOp && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="space-y-5 lg:col-span-7">
            <HandoverPaperCard handover={prevHandover} />

            {/* Open Manual Checklist */}
            <section className="rounded-[15px] border border-border-line bg-bg-surface p-5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ClipboardCheck className="h-4 w-4 text-accent-amber" />
                  <h2 className="text-base font-extrabold text-ink-primary">
                    오픈 매뉴얼 체크리스트
                  </h2>
                </div>
                {requiredManuals.length === 0 ? (
                  <span className="rounded-md bg-[#2e4033] px-2.5 py-0.5 text-xs font-bold text-status-green">
                    필수 항목 없음
                  </span>
                ) : missingRequiredCount > 0 ? (
                  <span className="rounded-md bg-[#473b25] px-2.5 py-0.5 text-xs font-bold text-status-gold tabular-nums">
                    필수 {missingRequiredCount}건 남음
                  </span>
                ) : (
                  <span className="rounded-md bg-[#2e4033] px-2.5 py-0.5 text-xs font-bold text-status-green">
                    필수 전체 완료
                  </span>
                )}
              </div>

              {openManuals.length === 0 ? (
                <p className="mt-3 text-xs text-ink-muted">
                  등록된 오픈 매뉴얼이 없습니다. 바로 매장을 오픈할 수 있습니다.
                </p>
              ) : (
                <ul className="mt-4 space-y-2.5">
                  {openManuals.map((manual) => {
                    const checked = Boolean(checkedMap[manual.id]);
                    const expanded = Boolean(expandedManualIds[manual.id]);
                    return (
                      <li
                        key={manual.id}
                        className={`rounded-[11px] border p-3 transition-colors ${
                          checked
                            ? "border-[#3c5743] bg-[#1c261f]"
                            : "border-border-line bg-bg-elevated"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <input
                            type="checkbox"
                            id={`open-manual-${manual.id}`}
                            checked={checked}
                            onChange={(e) =>
                              setCheckedMap((prev) => ({
                                ...prev,
                                [manual.id]: e.target.checked,
                              }))
                            }
                            className="mt-0.5 h-5 w-5 shrink-0 rounded accent-accent-amber"
                          />
                          <div className="min-w-0 flex-1">
                            <label
                              htmlFor={`open-manual-${manual.id}`}
                              className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-bold text-ink-primary"
                            >
                              <span>{manual.title}</span>
                              {manual.isRequired ? (
                                <span className="rounded bg-[#46332f] px-1.5 py-0.5 text-[10px] font-bold text-status-rose">
                                  필수
                                </span>
                              ) : (
                                <span className="rounded bg-[#33362f] px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
                                  참고
                                </span>
                              )}
                            </label>
                            {expanded && manual.content && (
                              <p className="mt-2 whitespace-pre-wrap text-xs leading-relaxed text-ink-muted">
                                {manual.content}
                              </p>
                            )}
                          </div>
                          {manual.content && (
                            <button
                              type="button"
                              onClick={() => toggleManualExpand(manual.id)}
                              aria-label="세부 가이드 열기/닫기"
                              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-ink-muted hover:bg-[#33362f] hover:text-ink-primary"
                            >
                              {expanded ? (
                                <ChevronUp className="h-4 w-4" />
                              ) : (
                                <ChevronDown className="h-4 w-4" />
                              )}
                            </button>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}

              {/* Handover confirmation checkbox */}
              <label className="mt-4 flex cursor-pointer items-center gap-3 rounded-[11px] border border-[#454a40] bg-[#1a1d19] p-3.5">
                <input
                  type="checkbox"
                  checked={prevHandoverConfirmed}
                  onChange={(e) => setPrevHandoverConfirmed(e.target.checked)}
                  className="h-5 w-5 shrink-0 rounded accent-accent-amber"
                />
                <span className="text-sm font-bold text-ink-primary">
                  전일 전달사항 확인 완료
                </span>
              </label>

              {/* Low Accuracy Warning for OWNER GPS Open */}
              {gpsPhase === "low_accuracy" && pendingOwnerFix && (
                <div
                  role="alert"
                  className="mt-4 space-y-3 rounded-[11px] border border-[#6b5732] bg-[#2c2519] p-3.5"
                >
                  <p className="text-xs font-bold text-status-gold">
                    실내 GPS 정확도 낮음 (±{Math.round(pendingOwnerFix.accuracy)}m)
                  </p>
                  <p className="text-xs text-ink-muted">
                    정확도가 낮으면 매장 반경({allowedRadiusM}m) 밖으로 판정될 수
                    있습니다.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => void handleOpenClick()}
                      className="min-h-[40px] rounded-[9px] bg-accent-amber px-3 text-xs font-bold text-accent-amber-ink"
                    >
                      다시 측정
                    </button>
                    <button
                      type="button"
                      onClick={() => submitOpen(pendingOwnerFix)}
                      className="min-h-[40px] rounded-[9px] border border-[#454a40] bg-[#2a2e27] px-3 text-xs font-semibold text-ink-primary"
                    >
                      현재 값으로 오픈 시도
                    </button>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="mt-4 flex items-start gap-2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3 text-xs text-status-rose"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Primary CTA */}
              <div className="mt-5 space-y-2">
                {role !== "OWNER" && !hasClockedInToday ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowAttendanceSheet(true)}
                      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover"
                    >
                      <LocateFixed className="h-4 w-4" />
                      출근 체크 먼저 하기
                    </button>
                    <p className="text-center text-xs text-ink-muted">
                      매니저와 오픈 권한을 받은 크루는 당일 출근 체크를 완료한 뒤
                      매장을 오픈할 수 있습니다.
                    </p>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={
                        isPending ||
                        gpsPhase === "measuring" ||
                        missingRequiredCount > 0 ||
                        !prevHandoverConfirmed
                      }
                      onClick={() => void handleOpenClick()}
                      className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <Sun className="h-4 w-4" />
                      {gpsPhase === "measuring"
                        ? "매장 반경 GPS 확인 중…"
                        : isPending
                          ? "매장 오픈 처리 중…"
                          : role === "OWNER" && !hasClockedInToday
                            ? "GPS 확인 후 매장 오픈 시작하기"
                            : "매장 오픈 시작하기"}
                    </button>
                    {role === "OWNER" && !hasClockedInToday && (
                      <p className="text-center text-[11px] text-ink-muted">
                        사장님은 출근 체크 없이도 매장 반경({allowedRadiusM}m) 내
                        GPS 검증 후 오픈할 수 있습니다.
                      </p>
                    )}
                  </>
                )}
              </div>
            </section>
          </div>

          {/* Right: Today's Open Shift / Scheduled Staff */}
          <aside className="space-y-4 lg:col-span-5">
            <section className="rounded-[15px] border border-border-line bg-bg-surface p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-extrabold text-ink-primary">
                  당일 근무 예정자
                </h2>
                <span className="text-xs font-semibold text-ink-muted tabular-nums">
                  {todayShifts.length}명
                </span>
              </div>

              {todayShifts.length === 0 ? (
                <p className="mt-3 text-xs text-ink-muted">
                  이 영업일에 배정된 근무 일정이 없습니다.
                </p>
              ) : (
                <ul className="mt-3.5 space-y-2.5">
                  {todayShifts.map((shift) => (
                    <li
                      key={shift.id}
                      className="flex items-center justify-between gap-3 rounded-[11px] border border-border-line bg-bg-elevated px-3.5 py-3"
                    >
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-ink-primary">
                            {shift.staffName}
                          </span>
                          {shift.isOpenShift ? (
                            <span className="rounded bg-[#473b25] px-1.5 py-0.5 text-[10px] font-bold text-status-gold">
                              오픈 권한
                            </span>
                          ) : (
                            <span className="rounded bg-[#33362f] px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
                              일반 근무
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs tabular-nums text-ink-muted">
                          {formatKstTime(shift.scheduledStartAt)} –{" "}
                          {formatKstTime(shift.scheduledEndAt)}
                        </p>
                      </div>

                      {shift.clockInAt ? (
                        <span className="rounded-md bg-[#2e4033] px-2 py-0.5 text-[11px] font-bold text-status-green tabular-nums">
                          {formatKstTime(shift.clockInAt)} 출근
                        </span>
                      ) : shift.isAbsent ? (
                        <span className="rounded-md bg-[#33362f] px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
                          미근무
                        </span>
                      ) : (
                        <span className="rounded-md bg-[#33362f] px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
                          출근 전
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </aside>
        </div>
      )}

      {/* STATE 2: OPENED */}
      {!prevUnclosedDate && todayOp?.status === "OPENED" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="space-y-4 rounded-[15px] border border-border-line bg-bg-surface p-5 lg:col-span-7">
            <h2 className="text-base font-extrabold text-ink-primary">
              오늘의 영업 타임라인
            </h2>

            <ol className="space-y-3">
              <li className="rounded-[12px] border border-[#3c5743] bg-[#1c261f] p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-bold text-status-green">
                    <CheckCircle2 className="h-4 w-4" />
                    매장 오픈 완료
                  </span>
                  <span className="text-xs font-semibold tabular-nums text-ink-primary">
                    {formatKstDateTime(todayOp.openedAt)}
                  </span>
                </div>
                <p className="mt-1 text-xs text-ink-muted">
                  오픈 담당: {todayOp.openedByName} · 오픈 매뉴얼 체크 스냅샷{" "}
                  <strong className="text-ink-primary tabular-nums">
                    {openCheckedCount}/{openSnapshot.length}건
                  </strong>
                </p>
              </li>

              <li className="rounded-[12px] border border-border-line bg-bg-elevated p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-2 text-sm font-bold text-accent-amber">
                    <Moon className="h-4 w-4" />
                    일일 마감 대기 중
                  </span>
                  <span className="rounded bg-[#33362f] px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
                    {todayOp.businessDate} 귀속
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-ink-muted">
                  자정을 넘긴 새벽 마감도 전날 오픈한 영업일({todayOp.businessDate}
                  ) 1건으로 자동 귀속됩니다.
                </p>

                {isAdmin ? (
                  <div className="mt-4">
                    <Link
                      href="/operations/close"
                      className="inline-flex min-h-[46px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover"
                    >
                      관리자 일일 마감 시작
                    </Link>
                  </div>
                ) : (
                  <p className="mt-3 text-xs font-medium text-ink-muted">
                    일일 마감은 사장 또는 매니저 권한으로 진행합니다.
                  </p>
                )}
              </li>
            </ol>

            {openSnapshot.length > 0 && (
              <details className="rounded-[11px] border border-border-line bg-bg-elevated p-3.5">
                <summary className="cursor-pointer text-xs font-bold text-ink-primary">
                  오픈 매뉴얼 체크 스냅샷 보기 ({openCheckedCount}/
                  {openSnapshot.length}건)
                </summary>
                <ul className="mt-3 space-y-1.5">
                  {openSnapshot.map((item) => (
                    <li
                      key={item.manual_id}
                      className="flex items-center justify-between text-xs"
                    >
                      <span className="text-ink-primary">{item.title}</span>
                      <span
                        className={
                          item.checked
                            ? "font-semibold text-status-green"
                            : "text-ink-muted"
                        }
                      >
                        {item.checked ? "체크됨" : "미체크"}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </section>

          <aside className="space-y-4 lg:col-span-5">
            <HandoverPaperCard handover={prevHandover} />
          </aside>
        </div>
      )}

      {/* STATE 3: CLOSED */}
      {!prevUnclosedDate && todayOp?.status === "CLOSED" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <section className="space-y-4 rounded-[15px] border border-[#4a4168] bg-bg-surface p-5 lg:col-span-7">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-ink-primary">
                마감 완료 기록
              </h2>
              <span className="rounded-full bg-[#312b47] px-3 py-1 text-xs font-bold text-[#c7b8ff]">
                마감 완료
              </span>
            </div>

            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-[11px] border border-border-line bg-bg-elevated p-3.5">
                <dt className="text-[11px] font-semibold text-ink-muted">
                  매장 오픈
                </dt>
                <dd className="mt-1 text-sm font-bold tabular-nums text-ink-primary">
                  {formatKstDateTime(todayOp.openedAt)}
                </dd>
                <p className="mt-0.5 text-xs text-ink-muted">
                  담당: {todayOp.openedByName} · 체크 {openCheckedCount}/
                  {openSnapshot.length}건
                </p>
              </div>
              <div className="rounded-[11px] border border-border-line bg-bg-elevated p-3.5">
                <dt className="text-[11px] font-semibold text-ink-muted">
                  일일 마감 (영업일 {todayOp.businessDate} 귀속)
                </dt>
                <dd className="mt-1 text-sm font-bold tabular-nums text-ink-primary">
                  {todayOp.closedAt ? formatKstDateTime(todayOp.closedAt) : "-"}
                </dd>
                <p className="mt-0.5 text-xs text-ink-muted">
                  담당: {todayOp.closedByName ?? "-"} · 체크 {closeCheckedCount}/
                  {closeSnapshot.length}건
                </p>
              </div>
            </dl>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {openSnapshot.length > 0 && (
                <details className="rounded-[11px] border border-border-line bg-bg-elevated p-3">
                  <summary className="cursor-pointer text-xs font-bold text-ink-primary">
                    오픈 체크 스냅샷 ({openCheckedCount}/{openSnapshot.length})
                  </summary>
                  <ul className="mt-2.5 space-y-1">
                    {openSnapshot.map((item) => (
                      <li
                        key={item.manual_id}
                        className="flex items-center justify-between text-xs"
                      >
                        <span className="text-ink-primary">{item.title}</span>
                        <span
                          className={
                            item.checked ? "text-status-green" : "text-ink-muted"
                          }
                        >
                          {item.checked ? "✓" : "-"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {closeSnapshot.length > 0 && (
                <details className="rounded-[11px] border border-border-line bg-bg-elevated p-3">
                  <summary className="cursor-pointer text-xs font-bold text-ink-primary">
                    마감 체크 스냅샷 ({closeCheckedCount}/{closeSnapshot.length})
                  </summary>
                  <ul className="mt-2.5 space-y-1">
                    {closeSnapshot.map((item) => (
                      <li
                        key={item.manual_id}
                        className="flex items-center justify-between text-xs"
                      >
                        <span className="text-ink-primary">{item.title}</span>
                        <span
                          className={
                            item.checked ? "text-status-green" : "text-ink-muted"
                          }
                        >
                          {item.checked ? "✓" : "-"}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </section>

          <aside className="lg:col-span-5">
            <HandoverPaperCard
              title="내일 오픈 전달사항"
              handover={{
                businessDate: todayOp.businessDate,
                memo: todayOp.closingHandoverMemo,
                noIssue: todayOp.noHandoverIssue,
                closedByName: todayOp.closedByName,
              }}
            />
          </aside>
        </div>
      )}

      {/* ADMIN SECTION: Past unlinked no-open attendances */}
      {isAdmin && !unlinkedListFailed && unlinkedNoOpenAttendances.length > 0 && (
        <section className="rounded-[15px] border border-[#6b5732] bg-[#242018] p-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-status-gold" />
              <h2 className="text-base font-extrabold text-status-gold">
                관리자 확인 필요 · 오픈 없이 지난 미연결 출근 기록
              </h2>
            </div>
            <span className="rounded-md bg-[#473b25] px-2 py-0.5 text-xs font-bold text-status-gold tabular-nums">
              {unlinkedNoOpenAttendances.length}건
            </span>
          </div>
          <p className="mt-1.5 text-xs text-ink-muted">
            매장 오픈 없이 지나간 과거 영업일의 출근 기록입니다. 월말 급여 확정
            전까지 실제 근무 확정 또는 미근무(무효) 처리를 완료해 주세요.
          </p>

          <ul className="mt-4 space-y-2.5">
            {unlinkedNoOpenAttendances.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[11px] border border-border-line bg-bg-surface px-4 py-3"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-ink-primary">
                      {item.staffName}
                    </span>
                    <span className="text-xs font-semibold tabular-nums text-accent-amber">
                      {formatBusinessDateKr(item.businessDate)}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs tabular-nums text-ink-muted">
                    출근 {item.clockInAt ? formatKstTime(item.clockInAt) : "미기입"}{" "}
                    · 퇴근{" "}
                    {item.clockOutAt ? formatKstTime(item.clockOutAt) : "미체크"}
                  </p>
                </div>

                {item.isPayrollLocked ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-[#33362f] px-2.5 py-1.5 text-xs font-semibold text-ink-muted">
                    <Lock className="h-3.5 w-3.5" />
                    급여 확정 잠금
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      setAdjustTarget({
                        targetProfileId: item.profileId,
                        targetName: item.staffName,
                        businessDate: item.businessDate,
                        payType: item.payType,
                        defaultBreakMinutes: item.defaultBreakMinutes,
                        existingClockInAt: item.clockInAt,
                        existingClockOutAt: item.clockOutAt,
                        existingBreakMinutes: null,
                        mode: "NO_OPEN_RESOLUTION",
                      })
                    }
                    className="min-h-[38px] rounded-[9px] border border-[#6b5732] bg-[#362c1c] px-3 text-xs font-bold text-status-gold hover:bg-[#443722]"
                  >
                    근무/미근무 확인
                  </button>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* ADMIN SECTION: no-open attendances confirmed as VOID, recoverable as WORKED (#64) */}
      {isAdmin && (unlinkedListFailed || voidedList.status === "failed") && (
        <section
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[15px] border border-[#6b433b] bg-[#2e201d] p-5"
        >
          <div className="min-w-0">
            <h2 className="text-sm font-extrabold text-[#f0b49f]">
              {unlinkedListFailed && voidedList.status === "failed"
                ? "확인이 필요한 출근 기록과 미근무로 확인한 출근 기록을 불러오지 못했어요"
                : unlinkedListFailed
                  ? "확인이 필요한 출근 기록을 불러오지 못했어요"
                  : "미근무로 확인한 출근 기록을 불러오지 못했어요"}
            </h2>
            <p className="mt-1 text-xs text-ink-muted">
              기록이 없는 것이 아니라 조회에 실패했습니다. 잠시 후 다시 시도해
              주세요.
            </p>
          </div>
          <button
            type="button"
            onClick={() => router.refresh()}
            className="min-h-[38px] rounded-[9px] border border-[#454a40] bg-[#2a2e27] px-3 text-xs font-bold text-accent-amber hover:bg-[#34392f]"
          >
            다시 불러오기
          </button>
        </section>
      )}

      {isAdmin && voidedList.status === "loaded" && voidedList.total > 0 && (
        <details
          open={voidedList.initiallyOpen}
          className="group rounded-[15px] border border-border-line bg-bg-surface p-5"
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2">
              <UserCheck className="h-4 w-4 text-ink-muted" />
              <span className="text-sm font-extrabold text-ink-primary">
                미근무로 확인한 출근 기록
              </span>
              <span className="rounded-md bg-[#33362f] px-2 py-0.5 text-xs font-bold tabular-nums text-ink-muted">
                {voidedList.total}건
              </span>
            </span>
            <ChevronDown className="h-4 w-4 text-ink-muted transition-transform group-open:rotate-180" />
          </summary>
          <p className="mt-2 text-xs text-ink-muted">
            오픈 없이 지난 영업일에 미근무(무효)로 확인해 급여에서 뺀 기록입니다.
            실제로 근무한 날이었다면 급여 확정 전에 실제 근무로 복구해 주세요.
          </p>

          <ul className="mt-4 space-y-2.5">
            {voidedNoOpenAttendances.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-[11px] border border-border-line bg-bg-elevated px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-ink-primary">
                      {item.staffName}
                    </span>
                    <span className="text-xs font-semibold tabular-nums text-accent-amber">
                      {formatBusinessDateKr(item.businessDate)}
                    </span>
                    <span className="rounded bg-[#46332f] px-1.5 py-0.5 text-[10px] font-bold text-status-rose">
                      미근무
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs tabular-nums text-ink-muted">
                    출근 {item.clockInAt ? formatKstTime(item.clockInAt) : "미기입"}{" "}
                    · 퇴근{" "}
                    {item.clockOutAt ? formatKstTime(item.clockOutAt) : "미체크"}
                  </p>
                  {(item.voidReason || item.voidedByName) && (
                    <p className="mt-0.5 break-words text-[11px] text-ink-muted">
                      {item.voidedByName ? `${item.voidedByName} 확인` : "확인"}
                      {item.voidReason ? ` · 사유: ${item.voidReason}` : ""}
                    </p>
                  )}
                </div>

                {item.isPayrollLocked ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-[#33362f] px-2.5 py-1.5 text-xs font-semibold text-ink-muted">
                    <Lock className="h-3.5 w-3.5" />
                    급여 확정 잠금
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      setAdjustTarget({
                        targetProfileId: item.profileId,
                        targetName: item.staffName,
                        businessDate: item.businessDate,
                        payType: item.payType,
                        defaultBreakMinutes: item.defaultBreakMinutes,
                        existingClockInAt: item.clockInAt,
                        existingClockOutAt: item.clockOutAt,
                        existingBreakMinutes: item.breakMinutes,
                        mode: "VOID_RECOVERY",
                        voidReason: item.voidReason,
                      })
                    }
                    className="min-h-[38px] rounded-[9px] border border-[#454a40] bg-[#2a2e27] px-3 text-xs font-bold text-accent-amber hover:bg-[#34392f]"
                  >
                    실제 근무로 복구
                  </button>
                )}
              </li>
            ))}
          </ul>

          {voidedList.pageCount > 1 && (
            <nav
              aria-label="미근무로 확인한 출근 기록 페이지"
              className="mt-4 flex items-center justify-between gap-3"
            >
              {voidedList.page > 1 ? (
                <Link
                  href={voidedPageHref(voidedList.page - 1)}
                  scroll={false}
                  className="inline-flex min-h-[38px] items-center rounded-[9px] border border-[#454a40] bg-[#2a2e27] px-3 text-xs font-bold text-ink-primary hover:bg-[#34392f]"
                >
                  더 최근 기록
                </Link>
              ) : (
                <span />
              )}
              <span className="text-xs tabular-nums text-ink-muted">
                {voidedList.page} / {voidedList.pageCount} 페이지
              </span>
              {voidedList.page < voidedList.pageCount ? (
                <Link
                  href={voidedPageHref(voidedList.page + 1)}
                  scroll={false}
                  className="inline-flex min-h-[38px] items-center rounded-[9px] border border-[#454a40] bg-[#2a2e27] px-3 text-xs font-bold text-ink-primary hover:bg-[#34392f]"
                >
                  더 오래된 기록
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </details>
      )}

      {/* Attendance Modal for non-OWNER pre-open clock-in */}
      <AttendanceSheet
        open={showAttendanceSheet}
        onClose={() => setShowAttendanceSheet(false)}
        onSuccess={showToast}
        allowedRadiusM={allowedRadiusM}
        currentBusinessDate={currentBusinessDate}
        prevUnclosedDate={prevUnclosedDate}
        todayClosed={todayOp?.status === "CLOSED"}
        myAttendance={myAttendance}
      />

      {/* Admin No-Open Resolution Modal */}
      <AdjustAttendanceSheet
        target={adjustTarget}
        shiftTimeDefaults={shiftTimeDefaults}
        onClose={() => setAdjustTarget(null)}
        onSuccess={showToast}
      />
    </div>
  );
}
