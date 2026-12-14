"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  confirmPayrollAction,
  type PayrollUnresolvedIssue,
} from "@/app/actions/payroll";
import { runAction } from "@/lib/actions/run-action";
import { usePayrollAdjustmentDraft } from "@/components/admin/usePayrollAdjustmentDraft";
import {
  formatAdjustmentSummary,
  summarizeAdjustments,
} from "@/lib/admin/payroll-adjustment-draft";
import {
  isMidMonthHireOnMonthlyPay,
  isMidMonthResignationOnMonthlyPay,
} from "@/lib/payroll/calc";
import {
  formatDurationMinutes,
  formatKstDateTime,
  formatWon,
} from "@/lib/time/format";
import type { PayType, UserRole } from "@/types/auth";

export interface AdminPayrollTargetRow {
  profileId: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  employmentStartedOn: string | null;
  employmentEndedOn: string | null;
  payType: PayType;
  totalWorkMinutes: number;
  workedDays: number;
  adjustedCount: number;
  basePay: number;
  confirmedAdjustmentAmount: number;
  confirmedAdjustmentNote: string | null;
  confirmedTotalPay: number | null;
  missingPayTerm: boolean;
}

interface AdminPayrollMonthSelection {
  selectedMonth: string;
  availableMonths: string[];
}

export interface AdminPayrollMonthData extends AdminPayrollMonthSelection {
  status: "LOADED";
  isConfirmable: boolean;
  isConfirmed: boolean;
  confirmedAt: string | null;
  rows: AdminPayrollTargetRow[];
}

/**
 * `UNAVAILABLE`: 정산에 필요한 기록을 읽지 못해 지급 대상과 금액을 모르는 상태.
 * 금액을 보여 주지 않고 확정할 수 없다.
 */
export type AdminPayrollState =
  | AdminPayrollMonthData
  | (AdminPayrollMonthSelection & { status: "UNAVAILABLE" });

interface AdminPayrollTabProps {
  /** Profile id of the signed-in OWNER; scopes the adjustment draft. */
  actorProfileId: string;
  state: AdminPayrollState;
  onToast: (message: string) => void;
}

const UNRESOLVED_REASON_LABELS: Record<string, string> = {
  OPEN_OPERATION: "미마감 영업일 존재",
  UNLINKED_ATTENDANCE: "오픈 없이 지난 미연결 출근 미확인",
  UNCLOSED_ATTENDANCE: "퇴근 미체크 근태 존재",
  OPERATION_NOT_CLOSED: "영업일 마감 미완료",
  MISSING_PAY_TERM: "적용 급여 조건 누락",
  BREAK_MINUTES_UNCONFIRMED: "시급제 실제 휴게시간 미확정",
};

function formatYearMonthKr(ym: string): string {
  const [y, m] = ym.split("-");
  return `${y}년 ${Number(m)}월`;
}

function PayrollMonthSelect({
  selectedMonth,
  availableMonths,
}: AdminPayrollMonthSelection) {
  const router = useRouter();
  const [isMonthSwitching, startMonthSwitch] = useTransition();

  return (
    <label className="flex items-center gap-2 rounded-[10px] border border-[#454a40] bg-[#1a1d19] px-3 py-2">
      {isMonthSwitching ? (
        <Loader2
          className="h-4 w-4 animate-spin text-accent-amber"
          aria-label="정산월 불러오는 중"
        />
      ) : (
        <CalendarRange className="h-4 w-4 text-accent-amber" />
      )}
      <select
        aria-label="정산월 선택"
        disabled={isMonthSwitching}
        value={selectedMonth}
        onChange={(e) => {
          const nextMonth = e.target.value;
          startMonthSwitch(() => {
            router.push(`/admin?tab=pay&month=${nextMonth}`);
          });
        }}
        className="bg-transparent text-sm font-bold tabular-nums text-ink-primary focus:outline-none disabled:opacity-60"
      >
        {availableMonths.map((ym) => (
          <option key={ym} value={ym} className="bg-[#20221f] text-ink-primary">
            {formatYearMonthKr(ym)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function AdminPayrollTab({
  actorProfileId,
  state,
  onToast,
}: AdminPayrollTabProps) {
  return state.status === "LOADED" ? (
    <PayrollMonthPanel
      actorProfileId={actorProfileId}
      data={state}
      onToast={onToast}
    />
  ) : (
    <PayrollUnavailable
      selectedMonth={state.selectedMonth}
      availableMonths={state.availableMonths}
    />
  );
}

/** 조정 초안을 읽거나 쓰지 않는다. 지급 대상을 모르는 채로 초안을 걸러 내면 조정이 사라진다. */
function PayrollUnavailable({
  selectedMonth,
  availableMonths,
}: AdminPayrollMonthSelection) {
  const router = useRouter();

  return (
    <section className="rounded-[15px] border border-border-line bg-bg-surface p-5">
      <div className="flex">
        <PayrollMonthSelect
          selectedMonth={selectedMonth}
          availableMonths={availableMonths}
        />
      </div>
      <div
        role="alert"
        className="mt-4 rounded-[12px] border border-[#6b433b] bg-[#2e201d] p-4 text-[#f0b49f]"
      >
        <p className="flex items-start gap-2 text-sm font-bold">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          급여 정산에 필요한 기록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.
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

function PayrollMonthPanel({
  actorProfileId,
  data,
  onToast,
}: {
  actorProfileId: string;
  data: AdminPayrollMonthData;
  onToast: (message: string) => void;
}) {
  const router = useRouter();
  // The draft is stored per owner and payroll month outside this component, so switching
  // tabs (which unmounts the payroll tab) no longer drops entered adjustments.
  const profileIds = useMemo(
    () => data.rows.map((row) => row.profileId),
    [data.rows],
  );
  const { adjustments, saveAdjustment, clearAdjustments } =
    usePayrollAdjustmentDraft(actorProfileId, data.selectedMonth, profileIds);
  const adjustmentSummary = useMemo(
    () => summarizeAdjustments(adjustments),
    [adjustments],
  );
  const [editingRow, setEditingRow] = useState<AdminPayrollTargetRow | null>(
    null,
  );
  const [adjAmountInput, setAdjAmountInput] = useState<string>("");
  const [adjNoteInput, setAdjNoteInput] = useState<string>("");
  const [unresolvedIssues, setUnresolvedIssues] = useState<
    PayrollUnresolvedIssue[]
  >([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const totalPayout = useMemo(() => {
    return data.rows.reduce((sum, row) => {
      if (data.isConfirmed && row.confirmedTotalPay !== null) {
        return sum + row.confirmedTotalPay;
      }
      const adj = adjustments[row.profileId]?.adjustment_amount ?? 0;
      return sum + Math.max(0, row.basePay + adj);
    }, 0);
  }, [adjustments, data.isConfirmed, data.rows]);

  // 월급제는 일할 계산이 없어(ADR-0008 · ADR-0010) 입사월·퇴사월에도 월급 전액이 기본급으로 잡힌다.
  // 사장이 조정 없이 확정해 과지급 스냅샷을 만들지 않도록, 조정이 비어 있는 대상을 따로 짚는다.
  const fullSalaryMonthGroups = useMemo(() => {
    if (data.isConfirmed) return [];
    const idsOf = (matches: (row: AdminPayrollTargetRow) => boolean) =>
      new Set(data.rows.filter(matches).map((row) => row.profileId));
    return [
      {
        label: "입사월",
        profileIds: idsOf((row) =>
          isMidMonthHireOnMonthlyPay({
            payType: row.payType,
            employmentStartedOn: row.employmentStartedOn,
            yearMonth: data.selectedMonth,
          }),
        ),
      },
      {
        label: "퇴사월",
        profileIds: idsOf((row) =>
          isMidMonthResignationOnMonthlyPay({
            payType: row.payType,
            employmentEndedOn: row.employmentEndedOn,
            yearMonth: data.selectedMonth,
          }),
        ),
      },
    ];
  }, [data.isConfirmed, data.rows, data.selectedMonth]);
  const unadjustedFullSalaryGroups = useMemo(
    () =>
      fullSalaryMonthGroups
        .map((group) => {
          const rows = data.rows.filter(
            (row) =>
              group.profileIds.has(row.profileId) &&
              (adjustments[row.profileId]?.adjustment_amount ?? 0) === 0,
          );
          return {
            label: group.label,
            count: rows.length,
            names: rows.map((row) => row.name).join(", "),
          };
        })
        .filter((group) => group.count > 0),
    [adjustments, data.rows, fullSalaryMonthGroups],
  );

  function openAdjustmentModal(row: AdminPayrollTargetRow) {
    const existing = adjustments[row.profileId];
    setEditingRow(row);
    // 조정한 적이 없으면 빈칸으로 시작한다. `0`을 채우면 지워지지 않아 `010000`처럼 보인다. (#92)
    setAdjAmountInput(
      existing?.adjustment_amount ? String(existing.adjustment_amount) : "",
    );
    setAdjNoteInput(existing?.adjustment_note ?? "");
  }

  function handleSaveAdjustment(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingRow) return;
    const parsed = Math.trunc(Number(adjAmountInput || "0"));
    if (!Number.isFinite(parsed)) return;

    saveAdjustment(editingRow.profileId, {
      adjustment_amount: parsed,
      adjustment_note: adjNoteInput.trim().slice(0, 120) || null,
    });
    setEditingRow(null);
  }

  function handleConfirmPayroll() {
    if (isPending || data.isConfirmed || !data.isConfirmable) return;
    const fullSalaryNotice = unadjustedFullSalaryGroups
      .map(
        (group) =>
          `\n\n⚠ ${group.label} 월급제 ${group.count}명(${group.names})은 일할 조정 없이 월급 전액으로 확정됩니다.`,
      )
      .join("");
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `${formatYearMonthKr(data.selectedMonth)} 급여를 확정하시겠습니까?\n\n반영할 급여 ${formatAdjustmentSummary(adjustmentSummary)}${fullSalaryNotice}\n\n확정 후에는 불변 스냅샷으로 저장되며 해당 월 근태·급여 수정이 잠깁니다.`,
      )
    ) {
      return;
    }

    setErrorMsg(null);
    setUnresolvedIssues([]);

    startTransition(async () => {
      const res = await runAction(() => confirmPayrollAction({
        yearMonth: data.selectedMonth,
        adjustments,
      }));

      if (!res.ok) {
        setErrorMsg(res.message);
        if (res.code === "PAYROLL_UNRESOLVED" && res.unresolved) {
          setUnresolvedIssues(res.unresolved);
        }
        return;
      }

      onToast(
        res.alreadyConfirmed
          ? `${formatYearMonthKr(data.selectedMonth)}은 이미 확정된 정산월입니다.`
          : `${formatYearMonthKr(data.selectedMonth)} 급여 확정 및 불변 스냅샷(${res.snapshotCount}명) 생성을 완료했어요.`,
      );
      clearAdjustments();
      router.refresh();
    });
  }

  const previewAdjustedTotal = editingRow
    ? Math.max(0, editingRow.basePay + (Math.trunc(Number(adjAmountInput)) || 0))
    : 0;

  return (
    <section className="space-y-4">
      {/* Month Bar & Summary */}
      <div className="rounded-[15px] border border-border-line bg-bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <PayrollMonthSelect
              selectedMonth={data.selectedMonth}
              availableMonths={data.availableMonths}
            />

            {data.isConfirmed ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-[#383542] px-2.5 py-1 text-xs font-bold text-status-violet">
                <ShieldCheck className="h-3.5 w-3.5" />
                확정 완료 (잠금)
              </span>
            ) : (
              <span className="rounded-md bg-[#473b25] px-2.5 py-1 text-xs font-bold text-status-gold">
                확정 전 집계
              </span>
            )}
          </div>

          <div className="text-right">
            <p className="text-[11px] font-semibold text-ink-muted">
              {data.isConfirmed ? "총 확정 정산액" : "확정 전 합계"} (
              {data.rows.length}명)
            </p>
            <p className="text-xl font-extrabold tabular-nums text-accent-amber">
              {formatWon(totalPayout)}
            </p>
            {!data.isConfirmed && (
              <p className="mt-0.5 text-[11px] text-ink-muted">
                시급제는 마감된 근무까지, 월급제는 월급 전액 기준
              </p>
            )}
          </div>
        </div>

        {data.isConfirmed && data.confirmedAt && (
          <p className="mt-3 text-xs text-ink-muted tabular-nums">
            불변 스냅샷 확정 시각: {formatKstDateTime(data.confirmedAt)} · 해당
            월의 근태 보정·미근무 처리 및 급여 조정은 영구 잠금됩니다.
          </p>
        )}

        {!data.isConfirmed && !data.isConfirmable && (
          <div
            role="status"
            className="mt-4 flex items-start gap-2 rounded-[10px] border border-[#6b5732] bg-[#2c2519] p-3 text-xs text-status-gold"
          >
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              정산월 마지막 영업일 종료(익월 1일 오전 6시 KST) 이후 확정할 수
              있습니다.
            </span>
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="mt-4 space-y-2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3.5 text-xs text-status-rose"
          >
            <div className="flex items-start gap-2 font-bold">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
            {unresolvedIssues.length > 0 && (
              <ul className="space-y-1 border-t border-[#59352e] pt-2 text-[11px] text-ink-primary">
                {unresolvedIssues.map((issue, idx) => (
                  <li
                    key={`${issue.business_date}-${issue.profile_id ?? "op"}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="tabular-nums font-semibold">
                      {issue.business_date}
                      {issue.name ? ` · ${issue.name}` : ""}
                    </span>
                    <span className="text-status-rose">
                      {UNRESOLVED_REASON_LABELS[issue.reason] ?? issue.reason}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {unadjustedFullSalaryGroups.map((group) => (
          <div
            key={group.label}
            role="status"
            className="mt-4 flex items-start gap-2 rounded-[10px] border border-[#6b5732] bg-[#2c2519] p-3 text-xs leading-relaxed text-status-gold"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              <strong className="font-extrabold">
                {group.label} 월급제 {group.count}명({group.names})
              </strong>
              은 일할 계산 없이 월급 전액이 잡혀 있습니다. 일할 지급이면 해당
              직원의 [조정 (+/-)]에 차감 금액을 입력한 뒤 확정해 주세요.
            </span>
          </div>
        ))}

        {/* Confirm CTA */}
        {!data.isConfirmed && (
          <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
            <p className="text-xs tabular-nums text-ink-muted">
              확정 시 반영할 급여{" "}
              <span
                className={
                  adjustmentSummary.count > 0
                    ? "font-bold text-ink-primary"
                    : undefined
                }
              >
                {formatAdjustmentSummary(adjustmentSummary)}
              </span>
            </p>
            <button
              type="button"
              disabled={!data.isConfirmable || isPending}
              onClick={handleConfirmPayroll}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-5 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              <CheckCircle2 className="h-4 w-4" />
              {isPending ? "급여 확정 처리 중…" : "선택한 월 급여 확정"}
            </button>
          </div>
        )}
      </div>

      {/* Eligible Targets List */}
      <div className="rounded-[15px] border border-border-line bg-bg-surface p-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-extrabold text-ink-primary">
            지급 대상 직원 ({data.rows.length}명)
          </h2>
          <span className="text-[11px] text-ink-muted">
            월중 퇴사자 · 0출근 월급제 포함 (OWNER 제외)
          </span>
        </div>

        {data.rows.length === 0 ? (
          <p className="mt-4 rounded-[11px] border border-border-line bg-bg-elevated p-5 text-center text-xs text-ink-muted">
            선택한 정산월에 해당하는 지급 대상 직원이 없습니다.
          </p>
        ) : (
          <ul className="mt-4 space-y-2.5">
            {data.rows.map((row) => {
              const adjAmount = data.isConfirmed
                ? row.confirmedAdjustmentAmount
                : (adjustments[row.profileId]?.adjustment_amount ?? 0);
              const adjNote = data.isConfirmed
                ? row.confirmedAdjustmentNote
                : (adjustments[row.profileId]?.adjustment_note ?? null);
              const finalTotal =
                data.isConfirmed && row.confirmedTotalPay !== null
                  ? row.confirmedTotalPay
                  : Math.max(0, row.basePay + adjAmount);

              return (
                <li
                  key={row.profileId}
                  className="rounded-[12px] border border-border-line bg-bg-elevated p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-ink-primary">
                          {row.name}
                        </span>
                        {row.payType === "MONTHLY" ? (
                          <span className="rounded bg-[#273742] px-2 py-0.5 text-[10px] font-bold text-status-blue">
                            월급제
                          </span>
                        ) : (
                          <span className="rounded bg-[#33362f] px-2 py-0.5 text-[10px] font-bold text-[#c0c3b7]">
                            시급제
                          </span>
                        )}
                        {!row.isActive && (
                          <span className="rounded bg-[#46332f] px-2 py-0.5 text-[10px] font-bold text-status-rose">
                            퇴사{row.employmentEndedOn ? ` (${row.employmentEndedOn})` : ""}
                          </span>
                        )}
                        {row.missingPayTerm && (
                          <span className="rounded bg-[#46332f] px-2 py-0.5 text-[10px] font-bold text-status-rose">
                            급여 조건 누락
                          </span>
                        )}
                        {fullSalaryMonthGroups
                          .filter((group) => group.profileIds.has(row.profileId))
                          .map((group) => (
                            <span
                              key={group.label}
                              className="rounded bg-[#473b25] px-2 py-0.5 text-[10px] font-bold text-status-gold"
                            >
                              {group.label} ·{" "}
                              {adjAmount === 0 ? "월급 전액" : "조정 반영"}
                            </span>
                          ))}
                      </div>

                      <p className="text-xs tabular-nums text-ink-muted">
                        근무 {row.workedDays}일 ·{" "}
                        {formatDurationMinutes(row.totalWorkMinutes)} · 보정{" "}
                        {row.adjustedCount}건
                      </p>

                      <p className="text-xs tabular-nums text-ink-muted">
                        기본 {formatWon(row.basePay)}
                        {adjAmount !== 0 && (
                          <span
                            className={
                              adjAmount > 0
                                ? " ml-2 font-bold text-status-green"
                                : " ml-2 font-bold text-status-rose"
                            }
                          >
                            조정 {adjAmount > 0 ? "+" : ""}
                            {formatWon(adjAmount)}
                          </span>
                        )}
                        {adjNote && (
                          <span className="ml-1.5 text-ink-muted">
                            ({adjNote})
                          </span>
                        )}
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <p className="text-[11px] text-ink-muted">최종 지급액</p>
                        <p className="text-base font-extrabold tabular-nums text-accent-amber">
                          {formatWon(finalTotal)}
                        </p>
                      </div>

                      {!data.isConfirmed && (
                        <button
                          type="button"
                          onClick={() => openAdjustmentModal(row)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-[8px] border border-[#454a40] bg-[#2a2e27] px-3 text-xs font-bold text-ink-primary hover:bg-[#34392f]"
                        >
                          <SlidersHorizontal className="h-3.5 w-3.5 text-accent-amber" />
                          조정 (+/-)
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* M1-B11: Monthly Payroll Adjustment Modal */}
      {editingRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="payroll-adjust-title"
          className="sheet-overlay z-50 flex items-end justify-center bg-black/75 p-0 md:items-center md:p-4"
        >
          <div className="max-h-[88%] w-full max-w-[440px] overflow-y-auto rounded-t-[18px] border border-[#42473d] bg-[#22251f] p-5 pb-0 shadow-2xl md:rounded-[17px]">
            <div className="flex items-center justify-between gap-2">
              <h3
                id="payroll-adjust-title"
                className="text-lg font-extrabold text-ink-primary"
              >
                {editingRow.name} · 월말 급여 조정
              </h3>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                aria-label="닫기"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-border-line bg-bg-elevated text-ink-muted"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAdjustment} className="mt-4 space-y-4">
              <div className="rounded-[11px] border border-border-line bg-bg-surface p-3.5 text-xs">
                <div className="flex justify-between text-ink-muted">
                  <span>기본 급여</span>
                  <span className="font-bold tabular-nums text-ink-primary">
                    {formatWon(editingRow.basePay)}
                  </span>
                </div>
                <div className="mt-2 flex justify-between border-t border-border-line pt-2 text-sm font-extrabold">
                  <span className="text-ink-primary">조정 후 예상 지급액</span>
                  <span className="tabular-nums text-accent-amber">
                    {formatWon(previewAdjustedTotal)}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-ink-muted">
                  최종 지급액은 0원 미만으로 내려가지 않습니다.
                </p>
              </div>

              <label className="block space-y-1.5">
                <span className="text-xs font-semibold text-ink-primary">
                  조정 금액 (원 · 보너스 +, 공제/가불 -)
                </span>
                <input
                  type="number"
                  step={1000}
                  value={adjAmountInput}
                  onChange={(e) => setAdjAmountInput(e.target.value)}
                  placeholder="0"
                  inputMode="numeric"
                  className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm tabular-nums text-ink-primary focus:border-accent-amber focus:outline-none"
                />
              </label>

              <label className="block space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-xs font-semibold text-ink-primary">
                    조정 사유 메모 (선택 · 최대 120자)
                  </span>
                  <span className="text-[11px] tabular-nums text-ink-muted">
                    {adjNoteInput.length} / 120
                  </span>
                </div>
                <input
                  type="text"
                  maxLength={120}
                  value={adjNoteInput}
                  onChange={(e) => setAdjNoteInput(e.target.value)}
                  placeholder="예: 만근 인센티브 / 선지급 가불 차감"
                  className="min-h-[44px] w-full rounded-[9px] border border-[#454a40] bg-[#1a1d19] px-3 text-sm text-ink-primary placeholder:text-ink-muted/60 focus:border-accent-amber focus:outline-none"
                />
              </label>

              <div className="sheet-actions sheet-actions-end">
                <button
                  type="submit"
                  className="inline-flex min-h-[46px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81]"
                >
                  조정 금액 적용 (확정 전 임시 반영)
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
