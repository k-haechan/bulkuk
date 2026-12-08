"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { AlertTriangle, UserCog, UserX, X } from "lucide-react";
import {
  deactivateStaffAction,
  updateStaffPayProfileAction,
} from "@/app/actions/staff";
import { runAction } from "@/lib/actions/run-action";
import {
  DEFAULT_HOURLY_WAGE,
  DEFAULT_MONTHLY_SALARY,
  HOURLY_WAGE_INPUT,
  MONTHLY_SALARY_INPUT,
} from "@/lib/admin/pay-input";
import type { AdminStaffItem } from "@/lib/admin/staff-list";
import { isMidMonthResignationOnMonthlyPay } from "@/lib/payroll/calc";
import { ROLE_LABELS } from "@/lib/auth/guards";
import type { PayType } from "@/types/auth";

interface AdminStaffEditModalProps {
  member: AdminStaffItem | null;
  todayBusinessDate: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
}

export function AdminStaffEditModal({
  member,
  todayBusinessDate,
  onClose,
  onSuccess,
}: AdminStaffEditModalProps) {
  if (!member || member.role === "OWNER") return null;

  return (
    <AdminStaffEditModalInner
      key={member.id}
      member={member}
      todayBusinessDate={todayBusinessDate}
      onClose={onClose}
      onSuccess={onSuccess}
    />
  );
}

function AdminStaffEditModalInner({
  member,
  todayBusinessDate,
  onClose,
  onSuccess,
}: {
  member: AdminStaffItem;
  todayBusinessDate: string;
  onClose: () => void;
  onSuccess: (message: string) => void;
}) {
  const router = useRouter();
  const [updatePayTerm, setUpdatePayTerm] = useState(false);
  const [effectiveFrom, setEffectiveFrom] = useState(todayBusinessDate);
  const [payType, setPayType] = useState<PayType>(
    member.payTerm?.payType ?? "HOURLY",
  );
  const [hourlyWage, setHourlyWage] = useState(
    String(member.payTerm?.hourlyWage ?? DEFAULT_HOURLY_WAGE),
  );
  const [monthlySalary, setMonthlySalary] = useState(
    String(member.payTerm?.monthlySalary ?? DEFAULT_MONTHLY_SALARY),
  );
  const [roundingUnit, setRoundingUnit] = useState<"10" | "1">(
    member.payTerm?.roundingUnit === 1 ? "1" : "10",
  );
  const [defaultBreakMinutes, setDefaultBreakMinutes] = useState(
    String(member.payTerm?.defaultBreakMinutes ?? 0),
  );
  const [employmentStartedOn, setEmploymentStartedOn] = useState(
    member.employmentStartedOn ?? todayBusinessDate,
  );
  // Write-only PII overwrite fields (never pre-populated from RSC payload)
  const [phone, setPhone] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [deactivateDate, setDeactivateDate] = useState(todayBusinessDate);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSaveUpdate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isPending) return;
    setErrorMsg(null);

    startTransition(async () => {
      const res = await runAction(() => updateStaffPayProfileAction({
        targetProfileId: member.id,
        effectiveFrom: updatePayTerm ? effectiveFrom : null,
        payType: updatePayTerm ? payType : null,
        hourlyWage:
          updatePayTerm && payType === "HOURLY" ? Number(hourlyWage) : null,
        monthlySalary:
          updatePayTerm && payType === "MONTHLY" ? Number(monthlySalary) : null,
        roundingUnit:
          updatePayTerm && payType === "HOURLY" ? Number(roundingUnit) : null,
        defaultBreakMinutes:
          updatePayTerm && payType === "HOURLY"
            ? Number(defaultBreakMinutes)
            : null,
        employmentStartedOn:
          employmentStartedOn !== member.employmentStartedOn
            ? employmentStartedOn
            : null,
        phone: phone.trim() || null,
        bankAccount: bankAccount.trim() || null,
      }));

      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }

      onSuccess(`${member.name}님의 급여·재직 정보를 업데이트했어요.`);
      onClose();
      router.refresh();
    });
  }

  // 월급제는 일할 계산이 없어 퇴사일이 속한 달의 월급 전액이 정산 대상에 잡힌다 (ADR-0008 · ADR-0010).
  const deactivateYearMonth = /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(deactivateDate)
    ? deactivateDate.slice(0, 7)
    : null;
  const fullSalaryMonthLabel =
    deactivateYearMonth &&
    isMidMonthResignationOnMonthlyPay({
      payType: member.payTerm?.payType ?? null,
      employmentEndedOn: deactivateDate,
      yearMonth: deactivateYearMonth,
    })
      ? `${Number(deactivateYearMonth.slice(0, 4))}년 ${Number(deactivateYearMonth.slice(5, 7))}월`
      : null;

  function handleDeactivate() {
    if (isPending) return;
    const fullSalaryNotice = fullSalaryMonthLabel
      ? `\n\n⚠ 월급제 직원은 일할 계산이 없어 ${fullSalaryMonthLabel} 급여에 월급 전액이 잡힙니다. 일할 지급이면 월말 급여 확정 화면에서 조정 금액으로 차감해 주세요.`
      : "";
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `${member.name}님을 퇴사(비활성화) 처리하시겠습니까? 즉시 앱 접근이 차단되며 미사용 초대 코드도 만료됩니다.${fullSalaryNotice}`,
      )
    ) {
      return;
    }
    setErrorMsg(null);

    startTransition(async () => {
      const res = await runAction(() => deactivateStaffAction({
        targetProfileId: member.id,
        employmentEndedOn: deactivateDate,
      }));

      if (!res.ok) {
        setErrorMsg(res.message);
        return;
      }

      onSuccess(`${member.name}님을 퇴사 · 접근 차단 처리했어요.`);
      onClose();
      router.refresh();
    });
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="staff-edit-modal-title"
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#070907bb] backdrop-blur-[2px] sm:items-center sm:p-4"
    >
      <div className="flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-[18px] border border-[#42473d] bg-[#22251f] shadow-2xl sm:max-w-[500px] sm:rounded-[17px]">
        <div className="flex items-center justify-between border-b border-border-line px-5 py-4">
          <h2
            id="staff-edit-modal-title"
            className="flex items-center gap-2 text-lg font-bold text-ink-primary"
          >
            <UserCog className="h-5 w-5 text-accent-amber" />
            {member.name} ({ROLE_LABELS[member.role]}) 관리
          </h2>
          <button
            type="button"
            onClick={() => !isPending && onClose()}
            aria-label="닫기"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-[#33362e]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="overflow-y-auto px-5 py-5 pb-[max(20px,env(safe-area-inset-bottom))]">
          {errorMsg && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] p-3 text-xs text-status-rose"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSaveUpdate} className="space-y-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-ink-primary">
                입사일
              </span>
              <input
                type="date"
                value={employmentStartedOn}
                onChange={(e) => setEmploymentStartedOn(e.target.value)}
                className="min-h-[42px] w-full rounded-[8px] border border-[#4a4f45] bg-[#1a1d19] px-3 text-sm tabular-nums text-ink-primary"
              />
            </label>

            {/* Optional Effective-Dated Pay Term Change */}
            <div className="space-y-3 rounded-[12px] border border-border-line bg-bg-surface p-3.5">
              <label className="flex cursor-pointer items-center gap-2.5 text-xs font-bold text-ink-primary">
                <input
                  type="checkbox"
                  checked={updatePayTerm}
                  onChange={(e) => setUpdatePayTerm(e.target.checked)}
                  className="h-4 w-4 rounded accent-accent-amber"
                />
                새 급여 조건(적용일 기준) 등록 · 변경
              </label>

              {updatePayTerm && (
                <div className="space-y-3 pt-1">
                  <label className="block space-y-1">
                    <span className="text-[11px] text-ink-muted">
                      급여 조건 적용일 (과거 확정월 불가)
                    </span>
                    <input
                      type="date"
                      required
                      value={effectiveFrom}
                      onChange={(e) => setEffectiveFrom(e.target.value)}
                      className="min-h-[40px] w-full rounded-[8px] border border-[#4a4f45] bg-[#151715] px-3 text-sm tabular-nums text-ink-primary"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => setPayType("HOURLY")}
                      className={`min-h-[38px] rounded-[7px] text-xs font-bold ${
                        payType === "HOURLY"
                          ? "bg-accent-amber text-accent-amber-ink"
                          : "border border-[#454a40] bg-[#151715] text-ink-muted"
                      }`}
                    >
                      시급제 (HOURLY)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPayType("MONTHLY")}
                      className={`min-h-[38px] rounded-[7px] text-xs font-bold ${
                        payType === "MONTHLY"
                          ? "bg-accent-amber text-accent-amber-ink"
                          : "border border-[#454a40] bg-[#151715] text-ink-muted"
                      }`}
                    >
                      월급제 (MONTHLY)
                    </button>
                  </div>

                  {payType === "HOURLY" ? (
                    <div className="space-y-2.5">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-ink-muted">
                          시급 (원)
                        </span>
                        <input
                          type="number"
                          required
                          inputMode="numeric"
                          min={HOURLY_WAGE_INPUT.min}
                          max={HOURLY_WAGE_INPUT.max}
                          step={HOURLY_WAGE_INPUT.step}
                          value={hourlyWage}
                          onChange={(e) => setHourlyWage(e.target.value)}
                          className="min-h-[40px] w-full rounded-[8px] border border-[#4a4f45] bg-[#151715] px-3 text-sm tabular-nums text-ink-primary"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block space-y-1">
                          <span className="text-[11px] text-ink-muted">
                            월 합계 절사 단위
                          </span>
                          <select
                            value={roundingUnit}
                            onChange={(e) =>
                              setRoundingUnit(e.target.value as "10" | "1")
                            }
                            className="min-h-[40px] w-full rounded-[8px] border border-[#4a4f45] bg-[#151715] px-2.5 text-xs text-ink-primary"
                          >
                            <option value="10">10원 단위 버림</option>
                            <option value="1">1원 단위 버림</option>
                          </select>
                        </label>
                        <label className="block space-y-1">
                          <span className="text-[11px] text-ink-muted">
                            기본 휴게 (분)
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={480}
                            value={defaultBreakMinutes}
                            onChange={(e) =>
                              setDefaultBreakMinutes(e.target.value)
                            }
                            className="min-h-[40px] w-full rounded-[8px] border border-[#4a4f45] bg-[#151715] px-2.5 text-sm tabular-nums text-ink-primary"
                          />
                        </label>
                      </div>
                    </div>
                  ) : (
                    <label className="block space-y-1">
                      <span className="text-[11px] text-ink-muted">
                        고정 월급 (원)
                      </span>
                      <input
                        type="number"
                        required
                        inputMode="numeric"
                        min={MONTHLY_SALARY_INPUT.min}
                        max={MONTHLY_SALARY_INPUT.max}
                        step={MONTHLY_SALARY_INPUT.step}
                        value={monthlySalary}
                        onChange={(e) => setMonthlySalary(e.target.value)}
                        className="min-h-[40px] w-full rounded-[8px] border border-[#4a4f45] bg-[#151715] px-3 text-sm tabular-nums text-ink-primary"
                      />
                    </label>
                  )}
                </div>
              )}
            </div>

            {/* Write-only PII overwrite inputs */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-ink-primary">
                  연락처 변경 (비워두면 유지)
                </span>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="새 연락처 입력 시에만 갱신"
                  className="min-h-[40px] w-full rounded-[8px] border border-[#4a4f45] bg-[#1a1d19] px-3 text-xs text-ink-primary"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-semibold text-ink-primary">
                  계좌번호 변경 (비워두면 유지)
                </span>
                <input
                  type="text"
                  value={bankAccount}
                  onChange={(e) => setBankAccount(e.target.value)}
                  placeholder="새 계좌 입력 시에만 갱신"
                  className="min-h-[40px] w-full rounded-[8px] border border-[#4a4f45] bg-[#1a1d19] px-3 text-xs text-ink-primary"
                />
              </label>
            </div>

            <button
              type="submit"
              disabled={isPending}
              className="inline-flex min-h-[44px] w-full items-center justify-center rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] disabled:opacity-45"
            >
              {isPending ? "저장 중…" : "직원 정보 저장"}
            </button>
          </form>

          {/* Danger Zone: Deactivate Staff */}
          {member.isActive && (
            <div className="mt-6 space-y-3 rounded-[12px] border border-[#6b433b] bg-[#2a1d1b] p-4">
              <div className="flex items-center gap-2 text-xs font-extrabold text-status-rose">
                <UserX className="h-4 w-4" />
                퇴사 · 접근 차단 처리
              </div>
              <p className="text-[11px] leading-relaxed text-ink-muted">
                퇴사 처리 시 즉시 모든 앱 접근이 차단되며 미사용 초대 코드도
                만료됩니다. 과거 급여 스냅샷 및 퇴사월 정산 대상은 유지됩니다.
                퇴사일은 마지막 근무 영업일로 입력하며, 급여를 이미 확정한 달의
                날짜는 지정할 수 없습니다.
              </p>
              {fullSalaryMonthLabel && (
                <p
                  role="status"
                  className="flex items-start gap-1.5 rounded-[8px] border border-[#6b5732] bg-[#2c2519] p-2.5 text-[11px] leading-relaxed text-status-gold"
                >
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>
                    월급제 직원은 일할 계산이 없어 {fullSalaryMonthLabel}{" "}
                    급여에 월급 전액이 잡힙니다. 일할 지급이면 월말 급여 확정
                    화면의 [조정 (+/-)]으로 차감해 주세요.
                  </span>
                </p>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={deactivateDate}
                  onChange={(e) => setDeactivateDate(e.target.value)}
                  aria-label="퇴사일"
                  className="min-h-[38px] flex-1 rounded-[8px] border border-[#6b433b] bg-[#1a1413] px-3 text-xs tabular-nums text-ink-primary"
                />
                <button
                  type="button"
                  disabled={isPending}
                  onClick={handleDeactivate}
                  className="min-h-[38px] rounded-[8px] border border-[#b56657] bg-[#46332f] px-3.5 text-xs font-bold text-status-rose hover:bg-[#593d38] disabled:opacity-45"
                >
                  퇴사 처리
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
