"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Clock,
  LocateFixed,
  PackagePlus,
  Store,
  Users,
} from "lucide-react";
import {
  AttendanceSheet,
  type ActiveAttendanceSummary,
} from "@/components/attendance/AttendanceSheet";
import {
  HandoverPaperCard,
  type HandoverMemoData,
} from "@/components/operations/HandoverPaperCard";
import { QuickSupplySheet } from "@/components/supplies/QuickSupplySheet";
import { ROLE_LABELS } from "@/lib/auth/guards";
import { formatAvatarInitials } from "@/lib/format/avatar";
import { formatBusinessDateKr, formatKstTime } from "@/lib/time/format";
import type { ProfileIdentity, UserRole } from "@/types/auth";

export interface TodayStaffRow {
  profileId: string;
  name: string;
  role: UserRole;
  isOpenShift: boolean;
  isAbsent: boolean;
  scheduledStartAt: string | null;
  scheduledEndAt: string | null;
  clockInAt: string | null;
  clockOutAt: string | null;
  attendanceStatus: "NORMAL" | "ADJUSTED" | null;
}

export interface HomeDashboardProps {
  profile: ProfileIdentity;
  storeName: string;
  allowedRadiusM: number;
  businessDate: string;
  operation: {
    id: string;
    businessDate: string;
    status: "OPENED" | "CLOSED";
    openedAt: string;
    closedAt: string | null;
  } | null;
  prevUnclosedOp: {
    id: string;
    businessDate: string;
    openedAt: string;
  } | null;
  prevHandover: HandoverMemoData | null;
  myAttendance: ActiveAttendanceSummary | null;
  isCrewOpenShiftToday: boolean;
  todayWorkers: TodayStaffRow[];
  pendingSupplyCount: number;
  urgentSupplyCount: number;
  pendingShiftRequestCount: number;
}

function getWorkerBadge(row: TodayStaffRow): {
  label: string;
  className: string;
} {
  if (row.clockInAt && !row.clockOutAt) {
    return {
      label: "근무 중",
      className: "bg-[#2e4033] text-status-green",
    };
  }
  if (row.clockInAt && row.clockOutAt) {
    return {
      label: row.attendanceStatus === "ADJUSTED" ? "보정 완료" : "퇴근 완료",
      className:
        row.attendanceStatus === "ADJUSTED"
          ? "bg-[#473b25] text-status-gold"
          : "bg-[#33362f] text-[#c0c3b7]",
    };
  }
  if (row.isAbsent) {
    return {
      label: "미근무 처리",
      className: "bg-[#46332f] text-status-rose",
    };
  }
  return {
    label: row.isOpenShift ? "오픈 담당 · 예정" : "출근 예정",
    className: row.isOpenShift
      ? "bg-[#473b25] text-status-gold"
      : "bg-[#33362f] text-ink-muted",
  };
}

export function HomeDashboardClient({
  profile,
  storeName,
  allowedRadiusM,
  businessDate,
  operation,
  prevUnclosedOp,
  prevHandover,
  myAttendance,
  isCrewOpenShiftToday,
  todayWorkers,
  pendingSupplyCount,
  urgentSupplyCount,
  pendingShiftRequestCount,
}: HomeDashboardProps) {
  const router = useRouter();
  const [attendanceOpen, setAttendanceOpen] = useState(false);
  const [supplyOpen, setSupplyOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const toastRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (toastRef.current !== null) {
        window.clearTimeout(toastRef.current);
      }
    };
  }, []);

  function showToast(msg: string) {
    setToast(msg);
    if (toastRef.current !== null) {
      window.clearTimeout(toastRef.current);
    }
    toastRef.current = window.setTimeout(() => setToast(null), 3600);
  }

  const isManagerOrOwner =
    profile.role === "OWNER" || profile.role === "MANAGER";
  const canOpenToday =
    !operation &&
    !prevUnclosedOp &&
    (isManagerOrOwner || isCrewOpenShiftToday);

  const isMyClockedIn = Boolean(
    myAttendance?.clockInAt && !myAttendance?.clockOutAt,
  );
  const isMyCompletedToday = Boolean(
    myAttendance?.clockInAt &&
      myAttendance?.clockOutAt &&
      myAttendance.businessDate === businessDate,
  );

  const workingCount = todayWorkers.filter(
    (w) => w.clockInAt && !w.clockOutAt,
  ).length;

  const opStatusLabel = prevUnclosedOp
    ? `이전 영업일(${prevUnclosedOp.businessDate}) 미마감`
    : operation?.status === "OPENED"
      ? `영업 중 · ${formatKstTime(operation.openedAt)} 오픈`
      : operation?.status === "CLOSED"
        ? `마감 완료 · ${operation.closedAt ? formatKstTime(operation.closedAt) : ""}`
        : "오픈 전";

  const opStatusDot = prevUnclosedOp
    ? "bg-status-rose"
    : operation?.status === "OPENED"
      ? "bg-status-green"
      : operation?.status === "CLOSED"
        ? "bg-status-violet"
        : "bg-status-gold";

  return (
    <div className="space-y-5">
      {/* Page Header + Primary Attendance Button */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight text-ink-primary md:text-[34px]">
            운영 홈
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            {formatBusinessDateKr(businessDate)} · {profile.name}님 (
            {ROLE_LABELS[profile.role]})
          </p>
        </div>

        <button
          type="button"
          onClick={() => setAttendanceOpen(true)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] transition-colors hover:bg-accent-amber-hover"
        >
          <LocateFixed className="h-4 w-4" aria-hidden="true" />
          {isMyClockedIn
            ? "퇴근 체크"
            : isMyCompletedToday
              ? "오늘 출퇴근 완료"
              : "출근 체크"}
        </button>
      </div>

      {/* Previous Business Day Unclosed Warning Banner */}
      {prevUnclosedOp && (
        <section
          role="alert"
          className="rounded-[14px] border border-[#73453c] bg-[#2e201d] p-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-status-rose" />
              <div>
                <h2 className="text-sm font-bold text-status-rose">
                  이전 영업일({prevUnclosedOp.businessDate}) 마감이 아직 완료되지
                  않았습니다
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#e8c6ba]">
                  이전 영업일이 열려 있으면 새 출근 체크와 오늘 매장 오픈이
                  차단됩니다. 미퇴근 직원은 기존 영업일 퇴근 체크를 진행해
                  주세요.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {isMyClockedIn && (
                <button
                  type="button"
                  onClick={() => setAttendanceOpen(true)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[9px] bg-accent-amber px-3.5 text-xs font-bold text-accent-amber-ink"
                >
                  <Clock className="h-3.5 w-3.5" />
                  기존 영업일 퇴근 체크
                </button>
              )}
              {isManagerOrOwner && (
                <Link
                  href="/operations/close"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[9px] border border-[#8e5a4f] bg-[#46332f] px-3.5 text-xs font-bold text-status-rose hover:bg-[#523b36]"
                >
                  일일 마감 바로가기
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Priority Open-Before Card for Open-Capable Staff */}
      {canOpenToday && (
        <section className="rounded-[15px] border border-[#615232] bg-[#25241e] p-4 md:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-md bg-[#473b25] px-2.5 py-0.5 text-xs font-semibold text-status-gold">
                <Store className="h-3.5 w-3.5" aria-hidden="true" />
                {isCrewOpenShiftToday
                  ? "오늘 오픈 담당 배정됨"
                  : "매장 오픈 대기"}
              </span>
              <h2 className="mt-2 text-lg font-extrabold tracking-tight text-ink-primary">
                전일 전달사항과 오픈 매뉴얼 확인 후 매장을 열어주세요
              </h2>
              <p className="mt-1 text-xs text-ink-muted">
                {profile.role === "OWNER"
                  ? "사장님은 출근 체크 없이도 매장 반경 내 GPS 확인으로 바로 오픈할 수 있습니다."
                  : isMyClockedIn
                    ? "출근 체크가 완료되었습니다. 오픈 화면에서 필수 매뉴얼 체크 후 오픈을 시작하세요."
                    : "먼저 출근 체크를 완료한 뒤 매장 오픈을 진행할 수 있습니다."}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {profile.role !== "OWNER" && !isMyClockedIn && (
                <button
                  type="button"
                  onClick={() => setAttendanceOpen(true)}
                  className="inline-flex min-h-[42px] items-center gap-1.5 rounded-[9px] bg-accent-amber px-4 text-xs font-bold text-accent-amber-ink"
                >
                  <LocateFixed className="h-3.5 w-3.5" />
                  출근 체크 먼저 하기
                </button>
              )}
              <Link
                href="/operations"
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-[9px] border border-[#6d5c39] bg-[#393426] px-4 text-xs font-bold text-[#ffd283] hover:bg-[#443e2d]"
              >
                오픈·마감으로 이동
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </section>
      )}

      {/* Storefront Hero Banner */}
      <section className="relative flex min-h-[192px] items-center overflow-hidden rounded-[15px] border border-[#464033] bg-[#332c1f] md:min-h-[210px]">
        <div className="absolute inset-y-0 left-[8%] right-0 md:left-[16%]">
          <Image
            src="/images/storefront.webp"
            alt={`${storeName} 매장 외관`}
            fill
            priority
            className="object-cover object-[center_42%]"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#29291e] via-[#29291e]/80 to-[#29291e]/20" />
        </div>

        <div className="relative z-[1] max-w-[540px] p-5 md:p-7">
          <span className="inline-flex items-center gap-2 rounded-md border border-[#5e5645] bg-[#1e1d16]/85 px-2.5 py-1 text-xs font-semibold text-ink-primary tabular-nums">
            <span className={`h-2 w-2 rounded-full ${opStatusDot}`} />
            {opStatusLabel}
          </span>
          <h2 className="mt-3 text-[28px] font-extrabold leading-tight tracking-tight text-ink-primary md:text-[36px]">
            {storeName}
          </h2>
          <p className="mt-1 text-xs text-[#e0dac7] md:text-sm">
            송파구 백제고분로41길 36 101호 · GPS 허용 반경 {allowedRadiusM}m
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setAttendanceOpen(true)}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-[9px] bg-[#ede8d7] px-4 text-xs font-bold text-[#302d22] transition-colors hover:bg-[#fff6d9]"
            >
              <LocateFixed className="h-3.5 w-3.5" />
              {isMyClockedIn ? "내 퇴근 체크" : "내 출퇴근 체크"}
            </button>
            {isManagerOrOwner && operation?.status === "OPENED" && (
              <Link
                href="/operations/close"
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-[9px] border border-[#615a4a] bg-[#20221f]/90 px-4 text-xs font-bold text-ink-primary hover:bg-[#2c2f2a]"
              >
                일일 마감
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        </div>
      </section>

      {/* 4 Metric Tiles (2x2 mobile / 4-col desktop) */}
      <section
        aria-label="오늘의 운영 현황"
        className="grid grid-cols-2 gap-2.5 md:grid-cols-4 md:gap-3"
      >
        <button
          type="button"
          onClick={() => setAttendanceOpen(true)}
          className="flex flex-col justify-between rounded-[13px] border border-border-line bg-bg-surface p-4 text-left transition-colors hover:border-[#4b5046]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink-muted">
              내 출퇴근
            </span>
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#2e4033] text-status-green">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-3">
            <p className="text-lg font-extrabold text-ink-primary tabular-nums md:text-xl">
              {isMyClockedIn
                ? "근무 중"
                : isMyCompletedToday
                  ? "퇴근 완료"
                  : "출근 전"}
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
              {myAttendance?.clockInAt
                ? `${formatKstTime(myAttendance.clockInAt)} 출근${myAttendance.clockOutAt ? ` · ${formatKstTime(myAttendance.clockOutAt)} 퇴근` : ""}`
                : "탭하여 GPS 체크"}
            </p>
          </div>
        </button>

        <Link
          href="/shifts"
          className="flex flex-col justify-between rounded-[13px] border border-border-line bg-bg-surface p-4 transition-colors hover:border-[#4b5046]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink-muted">
              {isManagerOrOwner ? "현재 근무 중" : "오늘 예정 근무"}
            </span>
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#473b25] text-status-gold">
              <Users className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-3">
            <p className="text-2xl font-extrabold text-ink-primary tabular-nums">
              {isManagerOrOwner
                ? `${workingCount}명`
                : todayWorkers.length > 0
                  ? `${todayWorkers.length}건`
                  : "없음"}
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
              {isManagerOrOwner
                ? `오늘 근무자 총 ${todayWorkers.length}명`
                : "근무표 확인하기"}
            </p>
          </div>
        </Link>

        <button
          type="button"
          onClick={() => setSupplyOpen(true)}
          className="flex flex-col justify-between rounded-[13px] border border-border-line bg-bg-surface p-4 text-left transition-colors hover:border-[#4b5046]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink-muted">
              필요 물품
            </span>
            <span
              className={`inline-flex h-8 w-8 items-center justify-center rounded-lg ${
                urgentSupplyCount > 0
                  ? "bg-[#46332f] text-status-rose"
                  : "bg-[#33362f] text-accent-amber"
              }`}
            >
              <PackagePlus className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-3">
            <p className="text-2xl font-extrabold text-ink-primary tabular-nums">
              {pendingSupplyCount}건
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
              {urgentSupplyCount > 0
                ? `긴급 ${urgentSupplyCount}건 · 탭하여 등록`
                : "탭하여 3초 등록"}
            </p>
          </div>
        </button>

        <Link
          href={isManagerOrOwner ? "/shifts?tab=requests" : "/payroll"}
          className="flex flex-col justify-between rounded-[13px] border border-border-line bg-bg-surface p-4 transition-colors hover:border-[#4b5046]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-ink-muted">
              {isManagerOrOwner ? "대타·변경 결재" : "내 급여"}
            </span>
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#383542] text-status-violet">
              <CalendarClock className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-3">
            <p className="text-2xl font-extrabold text-ink-primary tabular-nums">
              {isManagerOrOwner ? `${pendingShiftRequestCount}건` : "조회"}
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              {isManagerOrOwner ? "결재 대기 요청" : "예상·확정 급여 보기"}
            </p>
          </div>
        </Link>
      </section>

      {/* Quick Supply Card */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] border border-border-line bg-bg-surface px-4 py-3.5 md:px-5">
        <div className="flex items-center gap-3">
          <span
            className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
              urgentSupplyCount > 0
                ? "bg-[#46332f] text-status-rose"
                : "bg-[#292b27] text-accent-amber"
            }`}
          >
            <PackagePlus className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-bold text-ink-primary tabular-nums">
                매장 필요 물품 · 미처리 {pendingSupplyCount}건
              </h2>
              {urgentSupplyCount > 0 && (
                <span className="rounded-md bg-[#46332f] px-2 py-0.5 text-[11px] font-bold text-status-rose tabular-nums">
                  긴급 {urgentSupplyCount}건
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-ink-muted">
              {pendingSupplyCount > 0
                ? "부족한 소모품·재료를 3초 만에 추가하거나 목록을 확인하세요."
                : "부족한 소모품·재료를 3초 만에 등록해 주세요."}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSupplyOpen(true)}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[9px] bg-accent-amber px-3.5 text-xs font-bold text-accent-amber-ink hover:bg-accent-amber-hover"
          >
            <PackagePlus className="h-3.5 w-3.5" />
            바로 등록
          </button>
          <Link
            href="/store/supplies"
            className="inline-flex min-h-[40px] items-center gap-1 rounded-[9px] border border-[#454a40] bg-[#2a2e27] px-3.5 text-xs font-semibold text-ink-primary hover:bg-[#34392f]"
          >
            목록
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </section>

      {/* Main 2-Column Content: Today's Workers + Previous Day Handover Paper */}
      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <section className="rounded-[15px] border border-border-line bg-bg-surface p-4 md:p-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-lg font-extrabold tracking-tight text-ink-primary">
                {isManagerOrOwner ? "오늘의 근무자" : "내 오늘 근무"}
              </h2>
              <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                {businessDate} 영업일 기준
              </p>
            </div>
            <Link
              href="/shifts"
              className="text-xs font-semibold text-accent-amber hover:underline"
            >
              주간 근무표 →
            </Link>
          </div>

          {todayWorkers.length === 0 ? (
            <div className="mt-4 rounded-[11px] border border-dashed border-border-line bg-[#1a1d19] p-6 text-center text-xs text-ink-muted">
              이 영업일에 배정된 근무 일정이 없어요.
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-border-line">
              {todayWorkers.map((row) => {
                const badge = getWorkerBadge(row);
                return (
                  <li
                    key={row.profileId}
                    className="flex items-center justify-between gap-2.5 py-3 first:pt-1 last:pb-0"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#514431] text-xs font-bold text-[#e8cea0]">
                        {formatAvatarInitials(row.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-bold text-ink-primary">
                            {row.name}
                          </span>
                          <span className="text-[11px] text-ink-muted">
                            {ROLE_LABELS[row.role]}
                          </span>
                        </div>
                        <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                          {row.scheduledStartAt && row.scheduledEndAt
                            ? `예정 ${formatKstTime(row.scheduledStartAt)} – ${formatKstTime(row.scheduledEndAt)}`
                            : "일정 외 근무"}
                          {row.clockInAt
                            ? ` · 출근 ${formatKstTime(row.clockInAt)}`
                            : ""}
                          {row.clockOutAt
                            ? ` · 퇴근 ${formatKstTime(row.clockOutAt)}`
                            : ""}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1 text-[11px] font-semibold ${badge.className}`}
                    >
                      {badge.label}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* RLS lets a CREW read the handover memo only on an open-duty day.
            Hiding the card avoids showing "no issues" for a memo they cannot read. */}
        {(isManagerOrOwner || isCrewOpenShiftToday) && (
          <HandoverPaperCard handover={prevHandover} />
        )}
      </div>

      {/* Modals */}
      <AttendanceSheet
        open={attendanceOpen}
        onClose={() => setAttendanceOpen(false)}
        onSuccess={(msg) => {
          showToast(msg);
          router.refresh();
        }}
        allowedRadiusM={allowedRadiusM}
        currentBusinessDate={businessDate}
        prevUnclosedDate={prevUnclosedOp?.businessDate ?? null}
        todayClosed={operation?.status === "CLOSED"}
        myAttendance={myAttendance}
      />

      <QuickSupplySheet
        open={supplyOpen}
        onClose={() => setSupplyOpen(false)}
        onSuccess={(msg) => {
          showToast(msg);
          router.refresh();
        }}
      />

      {/* Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(76px+env(safe-area-inset-bottom))] left-1/2 z-50 w-max max-w-[92vw] -translate-x-1/2 rounded-[10px] bg-[#f1e8d1] px-4 py-2.5 text-sm font-bold text-[#28251e] shadow-xl md:bottom-6"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
