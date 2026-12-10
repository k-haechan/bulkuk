"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Lock,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import {
  createShiftAction,
  deleteShiftAction,
  requestShiftChangeAction,
  reviewShiftAction,
  updateShiftAction,
} from "@/app/actions/shifts";
import { runAction } from "@/lib/actions/run-action";
import {
  buildKstTimestamp,
  extractKstTimeParts,
  formatBusinessDateKr,
  formatKstTime,
} from "@/lib/time/format";
import type { UserRole } from "@/types/auth";

export interface ShiftStaffOption {
  id: string;
  name: string;
  role: UserRole;
  isActive: boolean;
}

export interface ShiftItemData {
  id: string;
  profileId: string;
  staffName: string;
  businessDate: string;
  scheduledStartAt: string;
  scheduledEndAt: string;
  isOpenShift: boolean;
  isAbsent: boolean;
  absentNote: string | null;
  requestStatus: "NONE" | "PENDING" | "APPROVED" | "REJECTED";
  requestedSubstituteId: string | null;
  requestedSubstituteName: string | null;
  requestedStartAt: string | null;
  requestedEndAt: string | null;
  requestNote: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  hasAttendance: boolean;
  isDateClosed: boolean;
  isPayrollLocked: boolean;
}

interface ShiftsClientProps {
  storeName: string;
  actorProfileId: string;
  actorRole: UserRole;
  todayBusinessDate: string;
  weekStartDate: string;
  weekDates: string[];
  initialTab: "schedule" | "requests";
  closedDates: string[];
  lockedMonths: string[];
  staffOptions: ShiftStaffOption[];
  weekShifts: ShiftItemData[];
  requestShifts: ShiftItemData[];
  myEligibleShifts: ShiftItemData[];
}

function addDays(dateStr: string, delta: number): string {
  const [y = 2026, m = 1, d = 1] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

const WEEKDAY_LABELS = ["월", "화", "수", "목", "금", "토", "일"];

export function ShiftsClient({
  storeName,
  actorProfileId,
  actorRole,
  todayBusinessDate,
  weekStartDate,
  weekDates,
  initialTab,
  closedDates,
  lockedMonths,
  staffOptions,
  weekShifts,
  requestShifts,
  myEligibleShifts,
}: ShiftsClientProps) {
  const router = useRouter();
  const isAdmin = actorRole === "OWNER" || actorRole === "MANAGER";
  const canRequestChange = actorRole === "CREW" || actorRole === "MANAGER";

  const [activeTab, setActiveTab] = useState<"schedule" | "requests">(initialTab);
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    weekDates.includes(todayBusinessDate)
      ? todayBusinessDate
      : (weekDates[0] ?? todayBusinessDate),
  );
  const [toast, setToast] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // M1-B05 Create/Edit Shift Modal state
  const [editorMode, setEditorMode] = useState<"closed" | "create" | "edit">(
    "closed",
  );
  const [editingShift, setEditingShift] = useState<ShiftItemData | null>(null);
  const [formProfileId, setFormProfileId] = useState<string>("");
  const [formDate, setFormDate] = useState<string>(selectedDate);
  const [formStartHhmm, setFormStartHhmm] = useState<string>("17:00");
  const [formEndHhmm, setFormEndHhmm] = useState<string>("23:00");
  const [formOvernight, setFormOvernight] = useState<boolean>(false);
  const [formIsOpenShift, setFormIsOpenShift] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // M1-B06 Shift Change Request Modal state
  const [showRequestModal, setShowRequestModal] = useState(false);
  const [reqShiftId, setReqShiftId] = useState<string>(
    myEligibleShifts[0]?.id ?? "",
  );
  const [reqSubId, setReqSubId] = useState<string>("");
  const [reqChangeTime, setReqChangeTime] = useState<boolean>(false);
  const [reqStartHhmm, setReqStartHhmm] = useState<string>("18:00");
  const [reqEndHhmm, setReqEndHhmm] = useState<string>("23:30");
  const [reqOvernight, setReqOvernight] = useState<boolean>(false);
  const [reqNote, setReqNote] = useState<string>("");
  const [reqError, setReqError] = useState<string | null>(null);

  const closedDateSet = useMemo(() => new Set(closedDates), [closedDates]);
  const lockedMonthSet = useMemo(() => new Set(lockedMonths), [lockedMonths]);

  const activeNonOwnerStaff = useMemo(
    () => staffOptions.filter((s) => s.isActive && s.role !== "OWNER"),
    [staffOptions],
  );
  const substituteCandidates = useMemo(
    () => activeNonOwnerStaff.filter((s) => s.id !== actorProfileId),
    [activeNonOwnerStaff, actorProfileId],
  );

  // 퇴사자는 선택지에 없다. 수정 중인 일정의 담당자가 퇴사자면 그 이름을 `(퇴사)`로 함께
  // 보여 준다(없으면 브라우저가 첫 재직 직원을 표시한다). 서버는 담당자를 그대로 둔 수정은
  // 받고, 퇴사자에게 새로 배정하는 것은 INVALID_SHIFT_PROFILE 로 거부한다.
  const retiredAssignee =
    editorMode === "edit" &&
    editingShift &&
    !staffOptions.some((s) => s.id === editingShift.profileId && s.isActive)
      ? editingShift
      : null;
  const keepsRetiredAssignee = retiredAssignee?.profileId === formProfileId;
  const canSaveAssignee =
    keepsRetiredAssignee ||
    activeNonOwnerStaff.some((s) => s.id === formProfileId);

  const shiftsByDate = useMemo(() => {
    const map = new Map<string, ShiftItemData[]>();
    for (const s of weekShifts) {
      const list = map.get(s.businessDate) ?? [];
      list.push(s);
      map.set(s.businessDate, list);
    }
    return map;
  }, [weekShifts]);

  const selectedDayShifts = shiftsByDate.get(selectedDate) ?? [];
  const isSelectedDateClosed = closedDateSet.has(selectedDate);
  const isSelectedDateLocked = lockedMonthSet.has(selectedDate.slice(0, 7));

  const pendingRequestCount = useMemo(
    () => requestShifts.filter((s) => s.requestStatus === "PENDING").length,
    [requestShifts],
  );

  const [isNavigatingWeek, startWeekNavigation] = useTransition();

  function navigateWeek(targetWeekStart: string) {
    const params = new URLSearchParams();
    params.set("tab", activeTab);
    params.set("week", targetWeekStart);
    startWeekNavigation(() => {
      router.push(`/shifts?${params.toString()}`);
    });
  }

  function switchTab(tab: "schedule" | "requests") {
    setActiveTab(tab);
    const params = new URLSearchParams();
    params.set("tab", tab);
    params.set("week", weekStartDate);
    router.replace(`/shifts?${params.toString()}`, { scroll: false });
  }

  function openCreateModal() {
    setEditingShift(null);
    setFormProfileId(activeNonOwnerStaff[0]?.id ?? "");
    setFormDate(selectedDate);
    setFormStartHhmm("17:00");
    setFormEndHhmm("23:00");
    setFormOvernight(false);
    setFormIsOpenShift(false);
    setModalError(null);
    setEditorMode("create");
  }

  function openEditModal(shift: ShiftItemData) {
    const startParts = extractKstTimeParts(
      shift.scheduledStartAt,
      shift.businessDate,
    );
    const endParts = extractKstTimeParts(
      shift.scheduledEndAt,
      shift.businessDate,
    );
    setEditingShift(shift);
    setFormProfileId(shift.profileId);
    setFormDate(shift.businessDate);
    setFormStartHhmm(startParts.hhmm);
    setFormEndHhmm(endParts.hhmm);
    setFormOvernight(endParts.nextDay);
    setFormIsOpenShift(shift.isOpenShift);
    setModalError(null);
    setEditorMode("edit");
  }

  // 변경 희망 시각·'자정 경과' 체크는 항상 지금 고른 일정에서 다시 계산한다.
  // 고른 일정이 없으면 이전에 열었던 일정의 값이 남지 않도록 기본값으로 되돌린다. (#33)
  function selectRequestShift(shiftId: string) {
    const chosen = myEligibleShifts.find((s) => s.id === shiftId) ?? null;
    setReqShiftId(shiftId);
    if (chosen) {
      const sp = extractKstTimeParts(chosen.scheduledStartAt, chosen.businessDate);
      const ep = extractKstTimeParts(chosen.scheduledEndAt, chosen.businessDate);
      setReqStartHhmm(sp.hhmm);
      setReqEndHhmm(ep.hhmm);
      setReqOvernight(ep.nextDay);
    } else {
      setReqStartHhmm("18:00");
      setReqEndHhmm("23:30");
      setReqOvernight(false);
    }
  }

  function openRequestModal(preselectShiftId?: string) {
    selectRequestShift(preselectShiftId ?? myEligibleShifts[0]?.id ?? "");
    setReqSubId("");
    setReqChangeTime(false);
    setReqNote("");
    setReqError(null);
    setShowRequestModal(true);
  }

  function handleSaveShift(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending) return;
    setModalError(null);

    const startIso = buildKstTimestamp(formDate, formStartHhmm, false);
    const endIso = buildKstTimestamp(formDate, formEndHhmm, formOvernight);
    if (!startIso || !endIso) {
      setModalError("출근/퇴근 예정 시각을 올바르게 입력해 주세요.");
      return;
    }
    if (new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      setModalError(
        "퇴근 예정 시각은 출근 시각보다 늦어야 합니다. 자정 이후라면 '익일(자정 경과)'을 체크해 주세요.",
      );
      return;
    }

    startTransition(async () => {
      const res =
        editorMode === "edit" && editingShift
          ? await runAction(() => updateShiftAction({
              shiftId: editingShift.id,
              profileId: formProfileId,
              scheduledStartAt: startIso,
              scheduledEndAt: endIso,
              isOpenShift: formIsOpenShift,
            }))
          : await runAction(() => createShiftAction({
              profileId: formProfileId,
              businessDate: formDate,
              scheduledStartAt: startIso,
              scheduledEndAt: endIso,
              isOpenShift: formIsOpenShift,
            }));

      if (!res.ok) {
        setModalError(res.message);
        return;
      }

      setEditorMode("closed");
      setToast(
        editorMode === "edit"
          ? "근무 일정을 수정했어요."
          : "새 근무 일정을 등록했어요.",
      );
      router.refresh();
    });
  }

  function handleDeleteShift(shift: ShiftItemData) {
    if (isPending) return;
    if (
      typeof window !== "undefined" &&
      !window.confirm(`${shift.staffName}님의 근무 일정을 삭제하시겠습니까?`)
    ) {
      return;
    }
    setErrorMsg(null);
    startTransition(async () => {
      const res = await runAction(() => deleteShiftAction(shift.id));
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      setToast(`${shift.staffName}님의 근무 일정을 삭제했어요.`);
      router.refresh();
    });
  }

  function handleSubmitRequest(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending) return;
    setReqError(null);

    const targetShift = myEligibleShifts.find((s) => s.id === reqShiftId);
    if (!targetShift) {
      setReqError("변경할 본인 근무 일정을 선택해 주세요.");
      return;
    }

    let reqStartIso: string | null = null;
    let reqEndIso: string | null = null;

    if (reqChangeTime) {
      reqStartIso = buildKstTimestamp(
        targetShift.businessDate,
        reqStartHhmm,
        false,
      );
      reqEndIso = buildKstTimestamp(
        targetShift.businessDate,
        reqEndHhmm,
        reqOvernight,
      );
      if (!reqStartIso || !reqEndIso) {
        setReqError("변경 희망 시각을 올바르게 입력해 주세요.");
        return;
      }
      if (new Date(reqEndIso).getTime() <= new Date(reqStartIso).getTime()) {
        setReqError("변경 퇴근 시각은 출근 시각보다 늦어야 합니다.");
        return;
      }
    }

    if (!reqSubId && !reqChangeTime) {
      setReqError("대타 직원 선택 또는 시간 변경 중 하나 이상을 입력해 주세요.");
      return;
    }

    startTransition(async () => {
      const res = await runAction(() => requestShiftChangeAction({
        shiftId: targetShift.id,
        requestedSubstituteId: reqSubId || null,
        requestedStartAt: reqStartIso,
        requestedEndAt: reqEndIso,
        requestNote: reqNote.trim() || null,
      }));

      if (!res.ok) {
        setReqError(res.message);
        return;
      }

      setShowRequestModal(false);
      setToast("대타·근무 변경 요청을 접수했어요.");
      router.refresh();
    });
  }

  function handleReview(
    shift: ShiftItemData,
    decision: "APPROVED" | "REJECTED",
  ) {
    if (isPending) return;
    setErrorMsg(null);
    startTransition(async () => {
      const res = await runAction(() => reviewShiftAction({
        shiftId: shift.id,
        decision,
      }));
      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }
      setToast(
        decision === "APPROVED"
          ? `${shift.staffName}님의 변경 요청을 승인했어요.`
          : `${shift.staffName}님의 변경 요청을 반려했어요.`,
      );
      router.refresh();
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-[960px] flex-col gap-5 pb-10">
      {/* Header */}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-accent-amber">{storeName}</p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink-primary">
            주간 근무표 · 대타·근무 변경
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canRequestChange && (
            <button
              type="button"
              onClick={() => openRequestModal()}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[9px] border border-[#454a40] bg-[#2a2e27] px-3.5 text-xs font-bold text-ink-primary hover:bg-[#34392f]"
            >
              <ArrowLeftRight className="h-3.5 w-3.5 text-accent-amber" />
              대타·변경 요청
            </button>
          )}
          {isAdmin && (
            <button
              type="button"
              disabled={isSelectedDateClosed || isSelectedDateLocked}
              onClick={openCreateModal}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[9px] bg-accent-amber px-3.5 text-xs font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Plus className="h-4 w-4" />
              일정 등록
            </button>
          )}
        </div>
      </header>

      {/* Tabs */}
      <div className="grid grid-cols-2 gap-1.5 rounded-[12px] border border-border-line bg-bg-surface p-1">
        <button
          type="button"
          onClick={() => switchTab("schedule")}
          className={`min-h-[42px] rounded-[8px] text-xs font-extrabold transition-colors ${
            activeTab === "schedule"
              ? "bg-accent-amber text-accent-amber-ink"
              : "text-ink-muted hover:text-ink-primary"
          }`}
        >
          주간 근무표
        </button>
        <button
          type="button"
          onClick={() => switchTab("requests")}
          className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-[8px] text-xs font-extrabold transition-colors ${
            activeTab === "requests"
              ? "bg-accent-amber text-accent-amber-ink"
              : "text-ink-muted hover:text-ink-primary"
          }`}
        >
          <span>{isAdmin ? "변경 결재" : "내 요청"}</span>
          {pendingRequestCount > 0 && (
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10px] tabular-nums ${
                activeTab === "requests"
                  ? "bg-accent-amber-ink/20 text-accent-amber-ink"
                  : "bg-[#46332f] text-status-rose"
              }`}
            >
              {pendingRequestCount}
            </span>
          )}
        </button>
      </div>

      {/* Toast & Error */}
      {toast && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-[11px] border border-[#3d6347] bg-[#1e2d22] px-4 py-3 text-xs font-semibold text-status-green"
        >
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {toast}
          </span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-ink-muted hover:text-ink-primary"
          >
            닫기
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[11px] border border-[#6b433b] bg-[#2e201d] p-3.5 text-xs text-status-rose"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* TAB 1: WEEKLY SCHEDULE */}
      {activeTab === "schedule" && (
        <div className="space-y-4">
          {/* Week Navigation */}
          <section className="rounded-[15px] border border-border-line bg-bg-surface p-4">
            <div className="flex items-center justify-between gap-1.5 sm:gap-2">
              <button
                type="button"
                disabled={isNavigatingWeek}
                onClick={() => navigateWeek(addDays(weekStartDate, -7))}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-0.5 whitespace-nowrap rounded-[8px] border border-[#454a40] bg-[#2a2e27] px-2.5 text-xs font-semibold text-ink-primary hover:bg-[#34392f] disabled:opacity-55 sm:gap-1 sm:px-3"
              >
                <ChevronLeft className="h-3.5 w-3.5 shrink-0" />
                이전 주
              </button>

              <div className="flex min-w-0 items-center justify-center gap-1.5 sm:gap-2">
                {isNavigatingWeek && (
                  <Loader2
                    className="h-3.5 w-3.5 shrink-0 animate-spin text-accent-amber"
                    aria-label="주간 근무표 불러오는 중"
                  />
                )}
                <span className="whitespace-nowrap text-xs font-bold tabular-nums text-ink-primary sm:hidden">
                  {(weekDates[0] ?? "").slice(5).replace("-", ".")} ~{" "}
                  {(weekDates[6] ?? "").slice(5).replace("-", ".")}
                </span>
                <span className="hidden whitespace-nowrap text-sm font-bold tabular-nums text-ink-primary sm:inline">
                  {weekDates[0]} ~ {weekDates[6]}
                </span>
                <button
                  type="button"
                  disabled={isNavigatingWeek}
                  onClick={() => {
                    setSelectedDate(todayBusinessDate);
                    startWeekNavigation(() => {
                      router.push("/shifts?tab=schedule");
                    });
                  }}
                  className="shrink-0 whitespace-nowrap rounded-md bg-[#33362f] px-2 py-1 text-[11px] font-bold text-accent-amber hover:bg-[#3f433a] disabled:opacity-55"
                >
                  오늘
                </button>
              </div>

              <button
                type="button"
                disabled={isNavigatingWeek}
                onClick={() => navigateWeek(addDays(weekStartDate, 7))}
                className="inline-flex min-h-[36px] shrink-0 items-center gap-0.5 whitespace-nowrap rounded-[8px] border border-[#454a40] bg-[#2a2e27] px-2.5 text-xs font-semibold text-ink-primary hover:bg-[#34392f] disabled:opacity-55 sm:gap-1 sm:px-3"
              >
                다음 주
                <ChevronRight className="h-3.5 w-3.5 shrink-0" />
              </button>
            </div>

            {/* 7-Day Calendar Strip */}
            <div className="mt-4 grid grid-cols-7 gap-1.5">
              {weekDates.map((dateStr, idx) => {
                const dayShifts = shiftsByDate.get(dateStr) ?? [];
                const isSelected = dateStr === selectedDate;
                const isToday = dateStr === todayBusinessDate;
                const isClosed = closedDateSet.has(dateStr);
                return (
                  <button
                    key={dateStr}
                    type="button"
                    onClick={() => setSelectedDate(dateStr)}
                    className={`flex flex-col items-center rounded-[10px] border px-1 py-2.5 transition-colors ${
                      isSelected
                        ? "border-accent-amber bg-[#362e1e] text-[#ffd283]"
                        : isToday
                          ? "border-[#5a5138] bg-bg-elevated text-ink-primary"
                          : "border-border-line bg-bg-elevated text-ink-muted hover:text-ink-primary"
                    }`}
                  >
                    <span className="text-[10px] font-semibold">
                      {WEEKDAY_LABELS[idx]}
                    </span>
                    <span className="mt-1 text-sm font-extrabold tabular-nums">
                      {Number(dateStr.slice(8, 10))}
                    </span>
                    <div className="mt-1.5 flex items-center gap-1">
                      {isClosed ? (
                        <Lock className="h-3 w-3 text-[#b2a4e8]" />
                      ) : dayShifts.length > 0 ? (
                        <span className="rounded-full bg-accent-amber/20 px-1.5 text-[10px] font-bold text-accent-amber tabular-nums">
                          {dayShifts.length}
                        </span>
                      ) : (
                        <span className="h-3 text-[10px] text-ink-muted/40">
                          ·
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Selected Day Shifts */}
          <section className="rounded-[15px] border border-border-line bg-bg-surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarDays className="h-4 w-4 text-accent-amber" />
                <h2 className="text-base font-extrabold text-ink-primary">
                  {formatBusinessDateKr(selectedDate)} 근무 예정자
                </h2>
              </div>
              {isSelectedDateClosed ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-[#312b47] px-2.5 py-1 text-[11px] font-bold text-[#c7b8ff]">
                  <Lock className="h-3 w-3" />
                  마감 완료 · 일정 수정 불가
                </span>
              ) : isSelectedDateLocked ? (
                <span className="inline-flex items-center gap-1 rounded-md bg-[#46332f] px-2.5 py-1 text-[11px] font-bold text-status-rose">
                  <Lock className="h-3 w-3" />
                  급여 확정 월 · 수정 불가
                </span>
              ) : null}
            </div>

            {selectedDayShifts.length === 0 ? (
              <p className="mt-4 rounded-[11px] border border-border-line bg-bg-elevated p-5 text-center text-xs text-ink-muted">
                이 영업일에 배정된 근무 일정이 없어요.
              </p>
            ) : (
              <ul className="mt-4 space-y-2.5">
                {selectedDayShifts.map((shift) => {
                  const isOwnEligible = myEligibleShifts.some(
                    (e) => e.id === shift.id,
                  );
                  return (
                    <li
                      key={shift.id}
                      className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-border-line bg-bg-elevated p-4"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-extrabold text-ink-primary">
                            {shift.staffName}
                          </span>
                          {shift.isOpenShift ? (
                            <span className="rounded bg-[#473b25] px-2 py-0.5 text-[10px] font-bold text-status-gold">
                              오픈 담당
                            </span>
                          ) : (
                            <span className="rounded bg-[#33362f] px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
                              일반 근무
                            </span>
                          )}
                          {shift.isAbsent && (
                            <span className="rounded bg-[#46332f] px-2 py-0.5 text-[10px] font-bold text-status-rose">
                              미근무
                            </span>
                          )}
                          {shift.requestStatus === "PENDING" && (
                            <span className="rounded bg-[#3c3324] px-2 py-0.5 text-[10px] font-bold text-[#ffd283]">
                              변경 결재 대기
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs tabular-nums text-ink-muted">
                          {formatKstTime(shift.scheduledStartAt)} –{" "}
                          {formatKstTime(shift.scheduledEndAt)}
                          {shift.hasAttendance && " · 출근 기록 있음"}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {isOwnEligible && (
                          <button
                            type="button"
                            onClick={() => openRequestModal(shift.id)}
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
                                onClick={() => openEditModal(shift)}
                                aria-label="일정 수정"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[#454a40] bg-[#2a2e27] text-ink-muted hover:text-ink-primary"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                disabled={shift.hasAttendance || isPending}
                                onClick={() => handleDeleteShift(shift)}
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
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      {/* TAB 2: CHANGE REQUESTS & APPROVALS */}
      {activeTab === "requests" && (
        <section className="rounded-[15px] border border-border-line bg-bg-surface p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-extrabold text-ink-primary">
              {isAdmin ? "대타·근무 변경 결재함" : "내 대타·근무 변경 요청"}
            </h2>
            <span className="text-xs text-ink-muted tabular-nums">
              대기 {pendingRequestCount}건 / 전체 {requestShifts.length}건
            </span>
          </div>

          {requestShifts.length === 0 ? (
            <p className="mt-4 rounded-[11px] border border-border-line bg-bg-elevated p-5 text-center text-xs text-ink-muted">
              접수된 대타·근무 변경 요청이 없습니다.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {requestShifts.map((req) => (
                <li
                  key={req.id}
                  className={`rounded-[12px] border p-4 ${
                    req.requestStatus === "PENDING"
                      ? "border-[#6b5732] bg-[#292318]"
                      : "border-border-line bg-bg-elevated"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-ink-primary">
                          {req.staffName}
                        </span>
                        <span className="text-xs font-semibold tabular-nums text-accent-amber">
                          {formatBusinessDateKr(req.businessDate)}
                        </span>
                        {req.requestStatus === "PENDING" ? (
                          <span className="rounded bg-[#473b25] px-2 py-0.5 text-[10px] font-bold text-status-gold">
                            결재 대기
                          </span>
                        ) : req.requestStatus === "APPROVED" ? (
                          <span className="rounded bg-[#2e4033] px-2 py-0.5 text-[10px] font-bold text-status-green">
                            승인됨
                          </span>
                        ) : (
                          <span className="rounded bg-[#46332f] px-2 py-0.5 text-[10px] font-bold text-status-rose">
                            반려됨
                          </span>
                        )}
                      </div>

                      <p className="text-xs tabular-nums text-ink-muted">
                        기존 일정: {formatKstTime(req.scheduledStartAt)} –{" "}
                        {formatKstTime(req.scheduledEndAt)}
                      </p>

                      {req.requestedSubstituteName && (
                        <p className="text-xs font-semibold text-ink-primary">
                          대타 요청: → {req.requestedSubstituteName}
                        </p>
                      )}
                      {req.requestedStartAt && req.requestedEndAt && (
                        <p className="text-xs font-semibold tabular-nums text-ink-primary">
                          희망 시각: → {formatKstTime(req.requestedStartAt)} –{" "}
                          {formatKstTime(req.requestedEndAt)}
                        </p>
                      )}
                      {req.requestNote && (
                        <p className="text-xs text-ink-muted">
                          사유: {req.requestNote}
                        </p>
                      )}
                    </div>

                    {isAdmin && req.requestStatus === "PENDING" && (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={
                            isPending || req.isDateClosed || req.isPayrollLocked
                          }
                          onClick={() => handleReview(req, "APPROVED")}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-[8px] bg-accent-amber px-3.5 text-xs font-bold text-accent-amber-ink disabled:opacity-45"
                        >
                          <Check className="h-3.5 w-3.5" />
                          승인
                        </button>
                        <button
                          type="button"
                          disabled={
                            isPending || req.isDateClosed || req.isPayrollLocked
                          }
                          onClick={() => handleReview(req, "REJECTED")}
                          className="inline-flex min-h-[38px] items-center gap-1 rounded-[8px] border border-[#6b433b] bg-[#362320] px-3.5 text-xs font-bold text-status-rose disabled:opacity-45"
                        >
                          <X className="h-3.5 w-3.5" />
                          반려
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* M1-B05: Shift Create/Edit Modal */}
      {editorMode !== "closed" && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="shift-editor-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 md:items-center md:p-4"
        >
          <div className="max-h-[88dvh] w-full max-w-[460px] overflow-y-auto rounded-t-[18px] border border-[#42473d] bg-[#22251f] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl md:rounded-[17px] md:pb-5">
            <div className="flex items-center justify-between gap-2">
              <h2
                id="shift-editor-title"
                className="text-lg font-extrabold text-ink-primary"
              >
                {editorMode === "edit" ? "근무 일정 수정" : "근무 일정 등록"}
              </h2>
              <button
                type="button"
                onClick={() => !isPending && setEditorMode("closed")}
                aria-label="닫기"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-line bg-bg-elevated text-ink-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveShift} className="mt-4 space-y-4">
              {modalError && (
                <div
                  role="alert"
                  className="rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3 text-xs text-status-rose"
                >
                  {modalError}
                </div>
              )}

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-ink-primary">
                  대상 직원 <span className="text-status-rose">*</span>
                </span>
                <select
                  required
                  value={formProfileId}
                  onChange={(e) => setFormProfileId(e.target.value)}
                  className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary focus:border-accent-amber focus:outline-none"
                >
                  {retiredAssignee && (
                    <option value={retiredAssignee.profileId}>
                      {retiredAssignee.staffName} (퇴사)
                    </option>
                  )}
                  {activeNonOwnerStaff.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.role === "MANAGER" ? "매니저" : "크루"})
                    </option>
                  ))}
                </select>
                {keepsRetiredAssignee && (
                  <span className="block text-[11px] leading-relaxed text-status-gold">
                    퇴사한 직원의 일정이에요. 담당자를 그대로 두면 시간을 고쳐
                    저장할 수 있어요.
                  </span>
                )}
              </label>

              {editorMode === "create" && (
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-ink-primary">
                    영업일 <span className="text-status-rose">*</span>
                  </span>
                  <input
                    type="date"
                    required
                    value={formDate}
                    onChange={(e) => setFormDate(e.target.value)}
                    className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm tabular-nums text-ink-primary focus:border-accent-amber focus:outline-none"
                  />
                </label>
              )}

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-ink-primary">
                    출근 예정 시각
                  </span>
                  <input
                    type="time"
                    required
                    value={formStartHhmm}
                    onChange={(e) => setFormStartHhmm(e.target.value)}
                    className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm tabular-nums text-ink-primary focus:border-accent-amber focus:outline-none"
                  />
                </label>
                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-ink-primary">
                    퇴근 예정 시각
                  </span>
                  <input
                    type="time"
                    required
                    value={formEndHhmm}
                    onChange={(e) => setFormEndHhmm(e.target.value)}
                    className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm tabular-nums text-ink-primary focus:border-accent-amber focus:outline-none"
                  />
                </label>
              </div>

              <div className="space-y-2 rounded-[11px] border border-border-line bg-bg-surface p-3">
                <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-ink-primary">
                  <input
                    type="checkbox"
                    checked={formOvernight}
                    onChange={(e) => setFormOvernight(e.target.checked)}
                    className="h-4 w-4 rounded accent-accent-amber"
                  />
                  자정 경과 (익일 새벽 퇴근)
                </label>
                <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-ink-primary">
                  <input
                    type="checkbox"
                    checked={formIsOpenShift}
                    onChange={(e) => setFormIsOpenShift(e.target.checked)}
                    className="h-4 w-4 rounded accent-accent-amber"
                  />
                  당일 오픈 담당 지정 (크루 오픈 권한 부여)
                </label>
              </div>

              <button
                type="submit"
                disabled={isPending || !canSaveAssignee}
                className="inline-flex min-h-[46px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] disabled:opacity-45"
              >
                {isPending
                  ? "저장 중…"
                  : editorMode === "edit"
                    ? "근무 일정 저장"
                    : "근무 일정 등록"}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* M1-B06: Shift Change Request Modal */}
      {showRequestModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="shift-request-title"
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 md:items-center md:p-4"
        >
          <div className="max-h-[88dvh] w-full max-w-[460px] overflow-y-auto rounded-t-[18px] border border-[#42473d] bg-[#22251f] p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-2xl md:rounded-[17px] md:pb-5">
            <div className="flex items-center justify-between gap-2">
              <h2
                id="shift-request-title"
                className="text-lg font-extrabold text-ink-primary"
              >
                대타 · 근무 변경 요청
              </h2>
              <button
                type="button"
                onClick={() => !isPending && setShowRequestModal(false)}
                aria-label="닫기"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-line bg-bg-elevated text-ink-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {myEligibleShifts.length === 0 ? (
              <div className="mt-4 rounded-[11px] border border-border-line bg-bg-surface p-4 text-center text-xs leading-relaxed text-ink-muted">
                변경 요청 가능한 본인 예정 근무(당일 미마감·미출근 및 미래 일정)가
                없습니다.
              </div>
            ) : (
              <form onSubmit={handleSubmitRequest} className="mt-4 space-y-4">
                {reqError && (
                  <div
                    role="alert"
                    className="rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3 text-xs text-status-rose"
                  >
                    {reqError}
                  </div>
                )}

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-ink-primary">
                    대상 근무 일정 <span className="text-status-rose">*</span>
                  </span>
                  <select
                    required
                    value={reqShiftId}
                    onChange={(e) => selectRequestShift(e.target.value)}
                    className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary focus:border-accent-amber focus:outline-none"
                  >
                    {myEligibleShifts.map((s) => (
                      <option key={s.id} value={s.id}>
                        {formatBusinessDateKr(s.businessDate)} (
                        {formatKstTime(s.scheduledStartAt)} –{" "}
                        {formatKstTime(s.scheduledEndAt)})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-ink-primary">
                    대타 담당 직원 (선택)
                  </span>
                  <select
                    value={reqSubId}
                    onChange={(e) => setReqSubId(e.target.value)}
                    className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary focus:border-accent-amber focus:outline-none"
                  >
                    <option value="">대타 없이 시간만 변경</option>
                    {substituteCandidates.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.role === "MANAGER" ? "매니저" : "크루"})
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-3 rounded-[11px] border border-border-line bg-bg-surface p-3.5">
                  <label className="flex cursor-pointer items-center gap-2.5 text-xs font-semibold text-ink-primary">
                    <input
                      type="checkbox"
                      checked={reqChangeTime}
                      onChange={(e) => setReqChangeTime(e.target.checked)}
                      className="h-4 w-4 rounded accent-accent-amber"
                    />
                    근무 시간 변경 함께 요청
                  </label>

                  {reqChangeTime && (
                    <div className="space-y-2.5 pt-1">
                      <div className="grid grid-cols-2 gap-2.5">
                        <label className="block space-y-1">
                          <span className="text-[11px] text-ink-muted">
                            희망 출근
                          </span>
                          <input
                            type="time"
                            required
                            value={reqStartHhmm}
                            onChange={(e) => setReqStartHhmm(e.target.value)}
                            className="min-h-[40px] w-full rounded-[8px] border border-[#454a40] bg-[#1a1d19] px-2.5 text-sm tabular-nums text-ink-primary"
                          />
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[11px] text-ink-muted">
                            희망 퇴근
                          </span>
                          <input
                            type="time"
                            required
                            value={reqEndHhmm}
                            onChange={(e) => setReqEndHhmm(e.target.value)}
                            className="min-h-[40px] w-full rounded-[8px] border border-[#454a40] bg-[#1a1d19] px-2.5 text-sm tabular-nums text-ink-primary"
                          />
                        </label>
                      </div>
                      <label className="flex cursor-pointer items-center gap-2 text-[11px] text-ink-muted">
                        <input
                          type="checkbox"
                          checked={reqOvernight}
                          onChange={(e) => setReqOvernight(e.target.checked)}
                          className="h-4 w-4 rounded accent-accent-amber"
                        />
                        자정 경과 (익일 새벽 퇴근)
                      </label>
                    </div>
                  )}
                </div>

                <label className="block space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink-primary">
                      요청 사유 (선택 · 최대 240자)
                    </span>
                    <span className="text-[11px] tabular-nums text-ink-muted">
                      {reqNote.length} / 240
                    </span>
                  </div>
                  <textarea
                    rows={3}
                    maxLength={240}
                    value={reqNote}
                    onChange={(e) => setReqNote(e.target.value)}
                    placeholder="예: 학교 시험 일정으로 박크루님과 대타 합의 완료했습니다."
                    className="w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] p-3 text-sm text-ink-primary placeholder:text-ink-muted/60 focus:border-accent-amber focus:outline-none"
                  />
                </label>

                <button
                  type="submit"
                  disabled={isPending}
                  className="inline-flex min-h-[46px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] disabled:opacity-45"
                >
                  {isPending ? "요청 전송 중…" : "변경 요청 접수하기"}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
