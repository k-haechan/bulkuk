"use client";

import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import type { HourlyBreakdownItem } from "@/lib/payroll/calc";
import {
  formatBusinessDateKr,
  formatDurationMinutes,
  formatKstDateTime,
  formatKstTime,
  formatWon,
} from "@/lib/time/format";
import type { PayType } from "@/types/auth";

export interface PayrollSnapshotView {
  yearMonth: string;
  payType: PayType;
  totalWorkMinutes: number;
  roundingUnit: number | null;
  monthlySalary: number;
  basePay: number;
  adjustmentAmount: number;
  adjustmentNote: string | null;
  totalPay: number;
  adjustedCount: number;
  confirmedAt: string;
  hourlyBreakdown: {
    business_date: string;
    worked_seconds: number;
    break_minutes: number;
    hourly_wage: number;
  }[];
}

export interface PayrollEstimateView {
  payType: PayType;
  roundingUnit: number | null;
  monthlySalary: number;
  totalWorkMinutes: number;
  workedDays: number;
  adjustedCount: number;
  basePay: number;
  totalPay: number;
  breakdown: HourlyBreakdownItem[];
  missingPayTerm: boolean;
}

/**
 * `UNAVAILABLE`: 급여 계산에 필요한 기록을 읽지 못해 금액을 보증할 수 없는 상태.
 * `NOT_PAY_TARGET`: 관리자 정산과 같은 지급 대상 판정(`isEligiblePayrollTarget`)에서 빠지는 달.
 */
export type PayrollEstimateState =
  | { status: "ESTIMATED"; estimate: PayrollEstimateView }
  | { status: "UNAVAILABLE" }
  | { status: "NOT_PAY_TARGET" };

interface PayrollClientProps {
  staffName: string;
  roleLabel: string;
  selectedMonth: string;
  availableMonths: string[];
  snapshot: PayrollSnapshotView | null;
  estimateState: PayrollEstimateState;
}

function formatYearMonthKr(ym: string): string {
  const [y, m] = ym.split("-");
  return `${y}년 ${Number(m)}월`;
}

function RetryNotice({ message }: { message: string }) {
  const router = useRouter();

  return (
    <div
      role="alert"
      className="mt-4 rounded-[12px] border border-[#6b433b] bg-[#2e201d] p-4 text-[#f0b49f]"
    >
      <p className="flex items-start gap-2 text-sm font-bold">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        {message}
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
  );
}

export function PayrollClient({
  staffName,
  roleLabel,
  selectedMonth,
  availableMonths,
  snapshot,
  estimateState,
}: PayrollClientProps) {
  const router = useRouter();

  const estimate =
    estimateState.status === "ESTIMATED" ? estimateState.estimate : null;
  const isConfirmed = Boolean(snapshot);
  const payType: PayType = snapshot?.payType ?? estimate?.payType ?? "HOURLY";

  const header = (
    <header className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <p className="text-xs font-semibold text-accent-amber">
          {staffName} ({roleLabel}) · 본인 정산 내역 전용
        </p>
        <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-ink-primary">
          내 급여
        </h1>
      </div>

      <label className="flex items-center gap-2 rounded-[10px] border border-border-line bg-bg-surface px-3 py-2">
        <CalendarRange className="h-4 w-4 text-accent-amber" />
        <select
          aria-label="정산월 선택"
          value={selectedMonth}
          onChange={(e) => router.push(`/payroll?month=${e.target.value}`)}
          className="bg-transparent text-sm font-bold tabular-nums text-ink-primary focus:outline-none"
        >
          {availableMonths.map((ym) => (
            <option key={ym} value={ym} className="bg-[#20221f] text-ink-primary">
              {formatYearMonthKr(ym)}
            </option>
          ))}
        </select>
      </label>
    </header>
  );

  if (!snapshot && !estimate) {
    return (
      <div className="mx-auto flex w-full max-w-[820px] flex-col gap-5 pb-10">
        {header}
        <section className="rounded-[16px] border border-border-line bg-bg-surface p-5">
          <p className="text-xs font-semibold text-ink-muted">
            {formatYearMonthKr(selectedMonth)}
          </p>
          {estimateState.status === "UNAVAILABLE" ? (
            <RetryNotice message="급여 계산에 필요한 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." />
          ) : (
            <p className="mt-4 rounded-[11px] border border-border-line bg-bg-elevated p-4 text-sm text-ink-muted">
              선택한 달은 근무 기간(입사일~퇴사일) 밖이라 급여 지급 대상이 아니에요.
              입사일·퇴사일이 다르다면 사장님께 문의해 주세요.
            </p>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-[820px] flex-col gap-5 pb-10">
      {header}

      {/* Summary Hero Card */}
      <section className="rounded-[16px] border border-border-line bg-bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {payType === "MONTHLY" ? (
              <span className="rounded-md bg-[#273742] px-2.5 py-1 text-xs font-bold text-status-blue">
                고정 월급제 · MONTHLY
              </span>
            ) : (
              <span className="rounded-md bg-[#33362f] px-2.5 py-1 text-xs font-bold text-[#c0c3b7]">
                시급제 · HOURLY
              </span>
            )}
            {isConfirmed ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-[#383542] px-2.5 py-1 text-xs font-bold text-status-violet">
                <ShieldCheck className="h-3.5 w-3.5" />
                확정 완료 · 불변 스냅샷
              </span>
            ) : (
              <span className="rounded-md bg-[#473b25] px-2.5 py-1 text-xs font-bold text-status-gold">
                확정 전 집계
              </span>
            )}
          </div>
          <span className="text-xs font-semibold text-ink-muted">
            {formatYearMonthKr(selectedMonth)}
          </span>
        </div>

        <div className="mt-5">
          <p className="text-xs font-medium text-ink-muted">
            {isConfirmed
              ? "최종 확정 정산 금액 (내부 정산 기준)"
              : payType === "MONTHLY"
                ? "이번 달 월급 (확정 전)"
                : "마감된 근무까지의 급여 (확정 전)"}
          </p>
          <p className="mt-1 text-3xl font-extrabold tracking-tight tabular-nums text-accent-amber sm:text-4xl">
            {formatWon(snapshot ? snapshot.totalPay : (estimate?.totalPay ?? 0))}
          </p>
          {snapshot ? (
            <p className="mt-1.5 text-xs text-ink-muted tabular-nums">
              확정 일시: {formatKstDateTime(snapshot.confirmedAt)}
            </p>
          ) : (
            <p className="mt-1.5 text-xs text-ink-muted">
              {payType === "MONTHLY"
                ? "근무 일수와 관계없이 월급 전액 기준이에요."
                : "마감하지 않은 오늘 근무와 남은 근무 일정은 아직 포함되지 않아요."}
            </p>
          )}
        </div>

        {/* 4 Metric Tiles */}
        <dl className="mt-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="rounded-[11px] border border-border-line bg-bg-elevated p-3">
            <dt className="text-[11px] font-semibold text-ink-muted">
              {payType === "MONTHLY" ? "월 기본급" : "기본 급여"}
            </dt>
            <dd className="mt-1 text-sm font-extrabold tabular-nums text-ink-primary">
              {formatWon(snapshot ? snapshot.basePay : (estimate?.basePay ?? 0))}
            </dd>
          </div>
          <div className="rounded-[11px] border border-border-line bg-bg-elevated p-3">
            <dt className="text-[11px] font-semibold text-ink-muted">
              월말 조정 (±)
            </dt>
            <dd
              className={`mt-1 text-sm font-extrabold tabular-nums ${
                (snapshot?.adjustmentAmount ?? 0) > 0
                  ? "text-status-green"
                  : (snapshot?.adjustmentAmount ?? 0) < 0
                    ? "text-status-rose"
                    : "text-ink-primary"
              }`}
            >
              {snapshot
                ? `${snapshot.adjustmentAmount > 0 ? "+" : ""}${formatWon(snapshot.adjustmentAmount)}`
                : "확정 시 반영"}
            </dd>
          </div>
          <div className="rounded-[11px] border border-border-line bg-bg-elevated p-3">
            <dt className="text-[11px] font-semibold text-ink-muted">
              총 근무시간
            </dt>
            <dd className="mt-1 text-sm font-extrabold tabular-nums text-ink-primary">
              {formatDurationMinutes(
                snapshot
                  ? snapshot.totalWorkMinutes
                  : (estimate?.totalWorkMinutes ?? 0),
              )}
            </dd>
          </div>
          <div className="rounded-[11px] border border-border-line bg-bg-elevated p-3">
            <dt className="text-[11px] font-semibold text-ink-muted">
              근태 보정 건수
            </dt>
            <dd className="mt-1 text-sm font-extrabold tabular-nums text-ink-primary">
              {snapshot ? snapshot.adjustedCount : (estimate?.adjustedCount ?? 0)}건
            </dd>
          </div>
        </dl>

        {snapshot?.adjustmentNote && (
          <div className="mt-4 rounded-[10px] border border-border-line bg-bg-elevated px-3.5 py-2.5 text-xs text-ink-primary">
            <span className="font-bold text-accent-amber">조정 사유 메모:</span>{" "}
            {snapshot.adjustmentNote}
          </div>
        )}

        {!isConfirmed && estimate?.missingPayTerm && (
          <p className="mt-4 text-xs text-status-gold">
            선택한 월에 적용 가능한 급여 조건이 아직 등록되지 않았습니다. 사장님께
            문의해 주세요.
          </p>
        )}
      </section>

      {/* Daily Attendance / Snapshot Breakdown */}
      <section className="rounded-[15px] border border-border-line bg-bg-surface p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-accent-amber" />
            <h2 className="text-base font-extrabold text-ink-primary">
              {isConfirmed ? "확정 정산 산출 근거" : "출퇴근 상세 내역"}
            </h2>
          </div>
          {payType === "HOURLY" && (
            <span className="text-[11px] text-ink-muted tabular-nums">
              월 합계 {snapshot?.roundingUnit ?? estimate?.roundingUnit ?? 10}원
              단위 1회 절사
            </span>
          )}
        </div>

        {isConfirmed && snapshot && snapshot.hourlyBreakdown.length > 0 ? (
          <ul className="mt-4 space-y-2.5">
            {snapshot.hourlyBreakdown.map((item) => (
              <li
                key={item.business_date}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[11px] border border-border-line bg-bg-elevated px-4 py-3 text-xs"
              >
                <div>
                  <p className="font-bold text-ink-primary">
                    {formatBusinessDateKr(item.business_date)}
                  </p>
                  <p className="mt-0.5 tabular-nums text-ink-muted">
                    근무 {formatDurationMinutes(Math.floor(item.worked_seconds / 60))} ·
                    휴게 {item.break_minutes}분
                  </p>
                </div>
                <span className="font-bold tabular-nums text-accent-amber">
                  적용 시급 {formatWon(item.hourly_wage)}
                </span>
              </li>
            ))}
          </ul>
        ) : estimate && estimate.breakdown.length > 0 ? (
          <ul className="mt-4 space-y-2.5">
            {estimate.breakdown.map((item) => (
              <li
                key={item.businessDate}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[11px] border border-border-line bg-bg-elevated px-4 py-3 text-xs"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-ink-primary">
                      {formatBusinessDateKr(item.businessDate)}
                    </span>
                    {item.status === "ADJUSTED" ? (
                      <span className="rounded bg-[#473b25] px-1.5 py-0.5 text-[10px] font-bold text-status-gold">
                        관리자 보정
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-0.5 rounded bg-[#2e4033] px-1.5 py-0.5 text-[10px] font-bold text-status-green">
                        <CheckCircle2 className="h-2.5 w-2.5" />
                        정상
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 tabular-nums text-ink-muted">
                    {formatKstTime(item.clockInAt)} –{" "}
                    {formatKstTime(item.clockOutAt)} (
                    {formatDurationMinutes(Math.floor(item.workedSeconds / 60))})
                    {payType === "HOURLY" ? ` · 휴게 ${item.breakMinutes}분` : ""}
                  </p>
                </div>
                {payType === "HOURLY" && (
                  <span className="font-bold tabular-nums text-accent-amber">
                    시급 {formatWon(item.hourlyWage)}
                  </span>
                )}
              </li>
            ))}
          </ul>
        ) : estimateState.status === "UNAVAILABLE" ? (
          <RetryNotice message="출퇴근 상세 내역을 불러오지 못했어요. 잠시 후 다시 시도해 주세요." />
        ) : (
          <p className="mt-4 rounded-[11px] border border-border-line bg-bg-elevated p-5 text-center text-xs text-ink-muted">
            {payType === "MONTHLY"
              ? "해당 월에 마감 완료된 출퇴근 기록이 아직 없습니다. 월급제 기본급 기준으로 표시됩니다."
              : "해당 월에 마감 완료된 출퇴근 기록이 없습니다."}
          </p>
        )}
      </section>
    </div>
  );
}
