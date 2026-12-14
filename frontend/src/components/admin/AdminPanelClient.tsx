"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  UserCog,
  UserPlus,
  X,
} from "lucide-react";
import {
  createStaffProfileAction,
  reissueInviteCodeAction,
} from "@/app/actions/staff";
import { runAction } from "@/lib/actions/run-action";
import {
  AdminPayrollTab,
  type AdminPayrollState,
} from "@/components/admin/AdminPayrollTab";
import {
  AdminShiftDefaultsSection,
  type AdminShiftDefaultsState,
} from "@/components/admin/AdminShiftDefaultsSection";
import { AdminStaffEditModal } from "@/components/admin/AdminStaffEditModal";
import {
  AdminStoreSettingsTab,
  type AdminStoreSettingsState,
} from "@/components/admin/AdminStoreSettingsTab";
import {
  HOURLY_WAGE_INPUT,
  MONTHLY_SALARY_INPUT,
  missingPayAmountMessage,
} from "@/lib/admin/pay-input";
import { ROLE_LABELS } from "@/lib/auth/guards";
import { buildKakaoInviteShareText } from "@/lib/auth/invite";
import { STAFF_NAME_MAX_LENGTH, parseStaffName } from "@/lib/auth/staff";
import { formatAvatarInitials } from "@/lib/format/avatar";
import type { AdminStaffItem } from "@/lib/admin/staff-list";
import type { PayType, UserRole } from "@/types/auth";

export type AdminTabKey = "staff" | "pay" | "settings";

const PAY_AMOUNT_ERROR_ID = "create-staff-pay-amount-error";
const NAME_ERROR_ID = "create-staff-name-error";

interface AdminPanelClientProps {
  actorProfileId: string;
  storeName: string;
  staff: AdminStaffItem[];
  loadError?: string | null;
  defaultStartedOn: string;
  initialTab: AdminTabKey;
  payrollData: AdminPayrollState;
  storeSettings: AdminStoreSettingsState;
  shiftDefaults: AdminShiftDefaultsState;
}

function formatWon(amount: number | null): string {
  if (amount === null || !Number.isFinite(amount)) return "-";
  return `${amount.toLocaleString("ko-KR")}원`;
}

function formatExpiry(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("ko-KR", {
    timeZone: "Asia/Seoul",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function AdminPanelClient({
  actorProfileId,
  storeName,
  staff,
  loadError = null,
  defaultStartedOn,
  initialTab,
  payrollData,
  storeSettings,
  shiftDefaults,
}: AdminPanelClientProps) {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<AdminTabKey>(initialTab);
  const [editingStaff, setEditingStaff] = useState<AdminStaffItem | null>(null);

  // Toast state
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  // Reissue pending target
  const [reissuingId, setReissuingId] = useState<string | null>(null);
  const [, startReissueTransition] = useTransition();

  // Create Staff Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [role, setRole] = useState<"CREW" | "MANAGER">("CREW");
  const [payType, setPayType] = useState<PayType>("HOURLY");
  const [hourlyWage, setHourlyWage] = useState("");
  const [monthlySalary, setMonthlySalary] = useState("");
  const [payAmountError, setPayAmountError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [roundingUnit, setRoundingUnit] = useState<"10" | "1">("10");
  const [defaultBreakMinutes, setDefaultBreakMinutes] = useState("0");
  const [employmentStartedOn, setEmploymentStartedOn] =
    useState(defaultStartedOn);
  const [phone, setPhone] = useState("");
  const [bankAccount, setBankAccount] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [createdResult, setCreatedResult] = useState<{
    staffName: string;
    role: "CREW" | "MANAGER";
    inviteCode: string;
    expiresAt: string;
  } | null>(null);
  const [isCreating, startCreateTransition] = useTransition();

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  function showToast(msg: string) {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
    }, 3200);
  }

  function openCreateModal() {
    setName("");
    setNameError(null);
    setRole("CREW");
    setPayType("HOURLY");
    setHourlyWage("");
    setMonthlySalary("");
    setPayAmountError(null);
    setRoundingUnit("10");
    setDefaultBreakMinutes("0");
    setEmploymentStartedOn(defaultStartedOn);
    setPhone("");
    setBankAccount("");
    setFormError(null);
    setCreatedResult(null);
    setIsModalOpen(true);
  }

  function closeModal() {
    if (isCreating) return;
    setIsModalOpen(false);
  }

  async function handleCopyInvite(params: {
    staffName: string;
    staffRole: UserRole;
    inviteCode: string;
  }) {
    const shareText = buildKakaoInviteShareText({
      storeName,
      staffName: params.staffName,
      role: params.staffRole,
      inviteCode: params.inviteCode,
      appUrl: window.location.origin,
    });
    const copied = await copyToClipboard(shareText);
    if (copied) {
      showToast("카카오톡 공유용 문구를 복사했어요.");
    } else {
      showToast(`초대 코드 ${params.inviteCode}를 직접 복사해 주세요.`);
    }
  }

  function handleReissue(member: AdminStaffItem) {
    if (reissuingId !== null) return;
    setReissuingId(member.id);

    startReissueTransition(async () => {
      const res = await runAction(() => reissueInviteCodeAction(member.id, 72));
      setReissuingId(null);
      if (!res.ok) {
        showToast(res.message);
        return;
      }
      showToast("새 6자리 초대 코드를 발급했어요 (기존 미사용 코드 자동 만료).");
      router.refresh();
    });
  }

  function handleCreateSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (isCreating) return;
    setFormError(null);

    // 이름과 금액을 함께 검사해 각 칸 아래에 안내를 띄운다. (#92 O-05)
    const parsedName = parseStaffName(name);
    setNameError(parsedName.ok ? null : parsedName.message);
    const missingAmount = missingPayAmountMessage(
      payType,
      payType === "HOURLY" ? hourlyWage : monthlySalary,
    );
    setPayAmountError(missingAmount);
    if (!parsedName.ok || missingAmount) return;
    const staffName = parsedName.name;

    startCreateTransition(async () => {
      const res = await runAction(() => createStaffProfileAction({
        name: staffName,
        role,
        payType,
        hourlyWage: payType === "HOURLY" ? Number(hourlyWage) : null,
        monthlySalary: payType === "MONTHLY" ? Number(monthlySalary) : null,
        employmentStartedOn,
        roundingUnit: Number(roundingUnit),
        defaultBreakMinutes:
          payType === "HOURLY" ? Number(defaultBreakMinutes) : 0,
        phone: phone.trim() || null,
        bankAccount: bankAccount.trim() || null,
        inviteExpiresHours: 72,
      }));

      if (!res.ok) {
        setFormError(res.message);
        return;
      }

      setCreatedResult({
        staffName,
        role,
        inviteCode: res.inviteCode,
        expiresAt: res.expiresAt,
      });
      showToast("직원 등록 및 6자리 초대 코드 발급을 완료했어요.");
      router.refresh();
    });
  }

  const activeUnlinkedCount = staff.filter(
    (s) => s.isActive && !s.isLinked,
  ).length;

  return (
    <div className="space-y-5">
      {/* Page Heading */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight text-ink-primary md:text-[34px]">
            매장 관리
          </h1>
          <p className="mt-1 text-sm text-ink-muted">
            {storeName} · 사장 전용
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-md bg-[#473b25] px-2.5 py-1 text-xs font-semibold text-status-gold">
          <Shield className="h-3.5 w-3.5" aria-hidden="true" />
          OWNER 전용
        </span>
      </div>

      {/* Sub-navigation Segments */}
      <div
        role="tablist"
        aria-label="매장 관리 하위 메뉴"
        className="flex w-fit max-w-full gap-1 overflow-x-auto rounded-[10px] border border-border-line bg-[#1d201b] p-1"
      >
        {(
          [
            ["staff", "직원·초대 코드"],
            ["pay", "월말 급여 확정"],
            ["settings", "매장 설정"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            onClick={() => setActiveTab(key)}
            className={`min-h-[37px] whitespace-nowrap rounded-[7px] px-3.5 text-sm font-semibold transition-colors ${
              activeTab === key
                ? "bg-[#373a31] text-[#ffe1a5]"
                : "text-[#b4b8aa] hover:text-ink-primary"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab 1: Staff & Invite Codes (Phase 2 Priority) */}
      {activeTab === "staff" && (
        <section className="max-w-[880px] rounded-[15px] border border-border-line bg-bg-surface p-5 md:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-ink-primary">
                직원 · 초대 코드 관리
              </h2>
              <p className="mt-0.5 text-xs text-ink-muted">
                {loadError
                  ? "목록 조회에 실패했습니다"
                  : `전체 ${staff.length}명 · 초대 대기 ${activeUnlinkedCount}명`}
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateModal}
              disabled={Boolean(loadError)}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[9px] bg-accent-amber px-3.5 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
              직원 등록
            </button>
          </div>

          {loadError ? (
            <div
              role="alert"
              className="rounded-[12px] border border-[#6b433b] bg-[#2e201d] p-4 text-[#f0b49f]"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold">
                    직원 목록을 불러오지 못했습니다
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-[#e2b1a1]">
                    {loadError}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => router.refresh()}
                className="mt-3.5 inline-flex min-h-[38px] items-center gap-1.5 rounded-[8px] border border-[#6b433b] bg-[#3c2723] px-3.5 text-xs font-semibold text-[#f3d1c4] transition-colors hover:bg-[#4a302b]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                다시 불러오기
              </button>
            </div>
          ) : (
            <div className="divide-y divide-border-line">
            {staff.map((member) => {
              const isOwner = member.role === "OWNER";
              const isReissuing = reissuingId === member.id;

              const statusPill = !member.isActive
                ? {
                    label: "퇴사 · 차단",
                    cls: "bg-[#46332f] text-status-rose",
                  }
                : member.isLinked
                  ? {
                      label: "연결됨",
                      cls: "bg-[#2e4033] text-status-green",
                    }
                  : {
                      label: "초대 대기",
                      cls: "bg-[#473b25] text-status-gold",
                    };

              const displayTerm = member.payTerm ?? member.upcomingPayTerm;

              const paySummary = isOwner
                ? "매장 전체 관리 · 급여 정산 제외"
                : member.payTerm
                  ? member.payTerm.payType === "MONTHLY"
                    ? `월급제 ${formatWon(member.payTerm.monthlySalary)} · 기본 휴게 0분`
                    : `시급제 ${formatWon(member.payTerm.hourlyWage)}/시간 · ${member.payTerm.roundingUnit}원 절사 · 기본 휴게 ${member.payTerm.defaultBreakMinutes}분`
                  : member.upcomingPayTerm
                    ? member.upcomingPayTerm.payType === "MONTHLY"
                      ? `${member.upcomingPayTerm.effectiveFrom} 적용 예정 · 월급제 ${formatWon(member.upcomingPayTerm.monthlySalary)}`
                      : `${member.upcomingPayTerm.effectiveFrom} 적용 예정 · 시급제 ${formatWon(member.upcomingPayTerm.hourlyWage)}/시간`
                    : "급여 조건 미등록";

              const upcomingSuffix =
                member.payTerm && member.upcomingPayTerm
                  ? ` · ${member.upcomingPayTerm.effectiveFrom} 변경 예정`
                  : "";

              return (
                <div key={member.id} className="space-y-3 py-4 first:pt-1 last:pb-1">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <span
                        className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                          isOwner
                            ? "bg-[#514431] text-[#e8cea0]"
                            : member.role === "MANAGER"
                              ? "bg-[#36454c] text-[#c4d3dd]"
                              : "bg-[#3a4837] text-[#c7d7b9]"
                        }`}
                      >
                        {formatAvatarInitials(member.name)}
                      </span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <strong className="text-[15px] font-bold text-ink-primary">
                            {member.name}
                          </strong>
                          <span className="rounded bg-[#33362f] px-1.5 py-0.5 text-[11px] font-semibold text-[#c0c3b7]">
                            {ROLE_LABELS[member.role]}
                          </span>
                          {displayTerm && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[11px] font-semibold ${
                                displayTerm.payType === "MONTHLY"
                                  ? "bg-[#273742] text-status-blue"
                                  : "bg-[#33362f] text-[#c0c3b7]"
                              }`}
                            >
                              {displayTerm.payType === "MONTHLY"
                                ? "월급제"
                                : "시급제"}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs text-ink-muted tabular-nums">
                          {paySummary}
                          {upcomingSuffix}
                          {member.employmentStartedOn
                            ? ` · 입사 ${member.employmentStartedOn}`
                            : ""}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-md px-2 py-1 text-xs font-semibold ${statusPill.cls}`}
                    >
                      {statusPill.label}
                    </span>
                  </div>

                  {/* Invite Code Control Bar for Unlinked Active Staff */}
                  {member.isActive && !member.isLinked && (
                    <div className="rounded-[12px] border border-border-line bg-[#1a1d19] p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-2.5">
                          <KeyRound className="h-4 w-4 shrink-0 text-accent-amber" />
                          {member.activeInvite ? (
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-lg font-bold tracking-[0.2em] text-accent-amber tabular-nums">
                                  {member.activeInvite.code}
                                </span>
                                <span className="text-xs text-ink-muted tabular-nums">
                                  만료 {formatExpiry(member.activeInvite.expiresAt)}
                                </span>
                              </div>
                              <p className="text-[11px] text-ink-muted">
                                재발급 시 기존 미사용 초대 코드는 즉시 자동 만료됩니다.
                              </p>
                            </div>
                          ) : (
                            <div>
                              <p className="text-xs font-semibold text-status-rose">
                                {member.hasExpiredOrUsedInvite
                                  ? "유효한 초대 코드가 만료되었습니다."
                                  : "발급된 초대 코드가 없습니다."}
                              </p>
                              <p className="text-[11px] text-ink-muted">
                                새 6자리 초대 코드를 발급해 직원에게 전달해 주세요.
                              </p>
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {member.activeInvite && (
                            <button
                              type="button"
                              onClick={() =>
                                handleCopyInvite({
                                  staffName: member.name,
                                  staffRole: member.role,
                                  inviteCode: member.activeInvite!.code,
                                })
                              }
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[#454a40] bg-[#2a2e27] px-3 text-xs font-semibold text-ink-primary transition-colors hover:bg-[#34392f]"
                            >
                              <Copy className="h-3.5 w-3.5" />
                              카톡 공유용 복사
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleReissue(member)}
                            disabled={isReissuing}
                            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[#615232] bg-[#393426] px-3 text-xs font-semibold text-[#ffd283] transition-colors hover:bg-[#473f2c] disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`h-3.5 w-3.5 ${isReissuing ? "animate-spin" : ""}`}
                            />
                            {isReissuing
                              ? "발급 중…"
                              : member.activeInvite
                                ? "코드 재발급"
                                : "초대 코드 발급"}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {isOwner ? (
                    <p className="flex items-center gap-1.5 text-xs text-ink-muted">
                      <Lock className="h-3.5 w-3.5 shrink-0" />
                      사장(OWNER) 계정은 급여 프로필을 생성하지 않으며 본인
                      비활성화가 차단됩니다.
                    </p>
                  ) : (
                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => setEditingStaff(member)}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[8px] border border-[#454a40] bg-[#2a2e27] px-3 text-xs font-semibold text-ink-primary transition-colors hover:bg-[#34392f]"
                      >
                        <UserCog className="h-3.5 w-3.5 text-accent-amber" />
                        급여 · 정보 · 퇴사 관리
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

            {staff.length === 0 && (
              <p className="py-6 text-center text-sm text-ink-muted">
                등록된 직원이 없습니다. 상단 [직원 등록] 버튼으로 첫 직원을
                추가해 주세요.
              </p>
            )}
            </div>
          )}
        </section>
      )}

      {/* Tab 2: Payroll Settlement & Confirmation */}
      {activeTab === "pay" && (
        <div className="max-w-[920px]">
          <AdminPayrollTab
            key={payrollData.selectedMonth}
            actorProfileId={actorProfileId}
            state={payrollData}
            onToast={showToast}
          />
        </div>
      )}

      {/* Tab 3: Store Settings (GPS + default shift hours) */}
      {activeTab === "settings" && (
        <div className="space-y-5">
          <AdminStoreSettingsTab state={storeSettings} onToast={showToast} />
          <AdminShiftDefaultsSection state={shiftDefaults} onToast={showToast} />
        </div>
      )}

      {/* M1-B07: Staff Edit / Deactivate Modal */}
      <AdminStaffEditModal
        member={editingStaff}
        todayBusinessDate={defaultStartedOn}
        onClose={() => setEditingStaff(null)}
        onSuccess={showToast}
      />

      {/* Staff Registration Modal / Bottom Sheet */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-staff-modal-title"
          className="sheet-overlay z-50 flex items-end justify-center bg-[#070907bb] backdrop-blur-[2px] sm:items-center sm:p-4"
        >
          <div className="flex max-h-[88%] w-full flex-col overflow-hidden rounded-t-[18px] border border-[#42473d] bg-[#22251f] shadow-2xl sm:max-w-[500px] sm:rounded-[17px]">
            <div className="flex items-center justify-between border-b border-border-line px-5 py-4">
              <h2
                id="create-staff-modal-title"
                className="flex items-center gap-2 text-lg font-bold text-ink-primary"
              >
                <UserPlus className="h-5 w-5 text-accent-amber" />
                {createdResult ? "초대 코드 발급 완료" : "신규 직원 사전 등록"}
              </h2>
              <button
                type="button"
                onClick={closeModal}
                disabled={isCreating}
                aria-label="닫기"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-[#33362e] hover:text-ink-primary disabled:opacity-40"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="sheet-scroll overflow-y-auto px-5 py-5 pb-[max(20px,env(safe-area-inset-bottom))]">
              {createdResult ? (
                <div className="space-y-4">
                  <div className="rounded-[12px] border border-[#354738] bg-[#1f2720] p-4 text-center">
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#2e4033] px-2.5 py-1 text-xs font-semibold text-status-green">
                      <Check className="h-3.5 w-3.5" />
                      {createdResult.staffName} ({ROLE_LABELS[createdResult.role]}) 등록 완료
                    </span>
                    <p className="mt-3 font-mono text-3xl font-bold tracking-[0.22em] text-accent-amber tabular-nums">
                      {createdResult.inviteCode}
                    </p>
                    <p className="mt-1.5 text-xs text-ink-muted tabular-nums">
                      유효기간: {formatExpiry(createdResult.expiresAt)} (1회 사용)
                    </p>
                  </div>

                  <p className="text-xs leading-relaxed text-ink-muted">
                    아래 버튼으로 카카오톡 공유 문구를 복사해 직원에게 전달하면,
                    카카오 로그인 후 6자리 코드 입력만으로 즉시 연결됩니다.
                  </p>

                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyInvite({
                          staffName: createdResult.staffName,
                          staffRole: createdResult.role,
                          inviteCode: createdResult.inviteCode,
                        })
                      }
                      className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] transition-colors hover:bg-accent-amber-hover"
                    >
                      <Copy className="h-4 w-4" />
                      카톡 공유용 복사
                    </button>
                    <button
                      type="button"
                      onClick={closeModal}
                      className="inline-flex min-h-[44px] w-full items-center justify-center rounded-[10px] border border-[#454a40] bg-[#2a2e27] px-4 text-sm font-semibold text-ink-primary hover:bg-[#34392f]"
                    >
                      목록으로 돌아가기
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleCreateSubmit} className="space-y-4">
                  {formError && (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-[10px] border border-[#6b433b] bg-[#2e201d] px-3.5 py-3 text-xs leading-relaxed text-[#f0b49f]"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{formError}</span>
                    </div>
                  )}

                  {/* Name */}
                  <div className="space-y-1.5">
                    <label className="block">
                      <span className="text-sm font-semibold text-ink-primary">
                        이름 <span className="text-status-rose">*</span>
                      </span>
                      <input
                        type="text"
                        name="name"
                        value={name}
                        onChange={(e) => {
                          setName(e.target.value);
                          setNameError(null);
                        }}
                        aria-required="true"
                        aria-invalid={nameError ? true : undefined}
                        aria-describedby={nameError ? NAME_ERROR_ID : undefined}
                        maxLength={STAFF_NAME_MAX_LENGTH}
                        placeholder="예: 김크루"
                        className="mt-1.5 min-h-[44px] w-full rounded-[8px] border border-[#4a4f45] bg-[#1a1d19] px-3 text-[15px] text-ink-primary focus:border-accent-amber focus:outline-none"
                      />
                    </label>
                    {nameError && (
                      <p
                        id={NAME_ERROR_ID}
                        role="alert"
                        className="text-xs font-semibold text-status-rose"
                      >
                        {nameError}
                      </p>
                    )}
                  </div>

                  {/* Role & Start Date */}
                  <div className="grid grid-cols-2 gap-3">
                    <label className="block">
                      <span className="text-sm font-semibold text-ink-primary">
                        직급 <span className="text-status-rose">*</span>
                      </span>
                      <select
                        name="role"
                        value={role}
                        onChange={(e) =>
                          setRole(e.target.value as "CREW" | "MANAGER")
                        }
                        className="mt-1.5 min-h-[44px] w-full rounded-[8px] border border-[#4a4f45] bg-[#1a1d19] px-3 text-sm text-ink-primary focus:border-accent-amber focus:outline-none"
                      >
                        <option value="CREW">크루 (CREW)</option>
                        <option value="MANAGER">매니저 (MANAGER)</option>
                      </select>
                    </label>

                    <label className="block">
                      <span className="text-sm font-semibold text-ink-primary">
                        입사일 <span className="text-status-rose">*</span>
                      </span>
                      <input
                        type="date"
                        name="employmentStartedOn"
                        value={employmentStartedOn}
                        onChange={(e) => setEmploymentStartedOn(e.target.value)}
                        required
                        className="mt-1.5 min-h-[44px] w-full rounded-[8px] border border-[#4a4f45] bg-[#1a1d19] px-3 text-sm text-ink-primary tabular-nums focus:border-accent-amber focus:outline-none"
                      />
                    </label>
                  </div>

                  {/* Pay Type Toggle: [시급제 | 월급제] */}
                  <div>
                    <span className="text-sm font-semibold text-ink-primary">
                      급여 형태 <span className="text-status-rose">*</span>
                    </span>
                    <div
                      role="radiogroup"
                      aria-label="급여 형태 선택"
                      className="mt-1.5 grid grid-cols-2 gap-1 rounded-[10px] border border-border-line bg-[#1a1d19] p-1"
                    >
                      <button
                        type="button"
                        role="radio"
                        aria-checked={payType === "HOURLY"}
                        onClick={() => {
                          setPayType("HOURLY");
                          setPayAmountError(null);
                        }}
                        className={`min-h-[40px] rounded-[7px] text-sm font-semibold transition-colors ${
                          payType === "HOURLY"
                            ? "bg-accent-amber text-accent-amber-ink"
                            : "text-ink-muted hover:text-ink-primary"
                        }`}
                      >
                        시급제 (HOURLY)
                      </button>
                      <button
                        type="button"
                        role="radio"
                        aria-checked={payType === "MONTHLY"}
                        onClick={() => {
                          setPayType("MONTHLY");
                          setPayAmountError(null);
                        }}
                        className={`min-h-[40px] rounded-[7px] text-sm font-semibold transition-colors ${
                          payType === "MONTHLY"
                            ? "bg-accent-amber text-accent-amber-ink"
                            : "text-ink-muted hover:text-ink-primary"
                        }`}
                      >
                        월급제 (MONTHLY)
                      </button>
                    </div>
                  </div>

                  {/* Pay Type Specific Fields */}
                  {payType === "HOURLY" ? (
                    <div className="space-y-3 rounded-[11px] border border-border-line bg-[#1b1e1a] p-3.5">
                      <label className="block">
                        <span className="text-sm font-semibold text-ink-primary">
                          기본 시급 (원) <span className="text-status-rose">*</span>
                        </span>
                        <input
                          type="number"
                          name="hourlyWage"
                          value={hourlyWage}
                          onChange={(e) => {
                            setHourlyWage(e.target.value);
                            setPayAmountError(null);
                          }}
                          aria-required="true"
                          aria-invalid={payAmountError ? true : undefined}
                          aria-describedby={
                            payAmountError ? PAY_AMOUNT_ERROR_ID : undefined
                          }
                          inputMode="numeric"
                          min={HOURLY_WAGE_INPUT.min}
                          max={HOURLY_WAGE_INPUT.max}
                          step={HOURLY_WAGE_INPUT.step}
                          className="mt-1.5 min-h-[44px] w-full rounded-[8px] border border-[#4a4f45] bg-[#151715] px-3 text-[15px] text-ink-primary tabular-nums focus:border-accent-amber focus:outline-none"
                        />
                      </label>
                      {payAmountError && (
                        <p
                          id={PAY_AMOUNT_ERROR_ID}
                          role="alert"
                          className="text-xs font-semibold text-status-rose"
                        >
                          {payAmountError}
                        </p>
                      )}

                      <div className="grid grid-cols-2 gap-3">
                        <label className="block">
                          <span className="text-xs font-semibold text-ink-primary">
                            원 단위 절사
                          </span>
                          <select
                            name="roundingUnit"
                            value={roundingUnit}
                            onChange={(e) =>
                              setRoundingUnit(e.target.value as "10" | "1")
                            }
                            className="mt-1.5 min-h-[42px] w-full rounded-[8px] border border-[#4a4f45] bg-[#151715] px-2.5 text-sm text-ink-primary focus:border-accent-amber focus:outline-none"
                          >
                            <option value="10">10원 단위 절사</option>
                            <option value="1">1원 단위</option>
                          </select>
                        </label>

                        <label className="block">
                          <span className="text-xs font-semibold text-ink-primary">
                            기본 휴게시간 (분)
                          </span>
                          <input
                            type="number"
                            name="defaultBreakMinutes"
                            value={defaultBreakMinutes}
                            onChange={(e) =>
                              setDefaultBreakMinutes(e.target.value)
                            }
                            min={0}
                            max={480}
                            className="mt-1.5 min-h-[42px] w-full rounded-[8px] border border-[#4a4f45] bg-[#151715] px-3 text-sm text-ink-primary tabular-nums focus:border-accent-amber focus:outline-none"
                          />
                        </label>
                      </div>

                      <p className="text-[11px] leading-relaxed text-ink-muted">
                        벌컥 기본 휴게시간은 0분(휴게 없음)이며, 일일 마감 시
                        실제 휴게가 있는 날에만 조정할 수 있습니다.
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5 rounded-[11px] border border-border-line bg-[#1b1e1a] p-3.5">
                      <label className="block">
                        <span className="text-sm font-semibold text-ink-primary">
                          고정 월급 (원) <span className="text-status-rose">*</span>
                        </span>
                        <input
                          type="number"
                          name="monthlySalary"
                          value={monthlySalary}
                          onChange={(e) => {
                            setMonthlySalary(e.target.value);
                            setPayAmountError(null);
                          }}
                          aria-required="true"
                          aria-invalid={payAmountError ? true : undefined}
                          aria-describedby={
                            payAmountError ? PAY_AMOUNT_ERROR_ID : undefined
                          }
                          inputMode="numeric"
                          min={MONTHLY_SALARY_INPUT.min}
                          max={MONTHLY_SALARY_INPUT.max}
                          step={MONTHLY_SALARY_INPUT.step}
                          className="mt-1.5 min-h-[44px] w-full rounded-[8px] border border-[#4a4f45] bg-[#151715] px-3 text-[15px] text-ink-primary tabular-nums focus:border-accent-amber focus:outline-none"
                        />
                      </label>
                      {payAmountError && (
                        <p
                          id={PAY_AMOUNT_ERROR_ID}
                          role="alert"
                          className="text-xs font-semibold text-status-rose"
                        >
                          {payAmountError}
                        </p>
                      )}
                      <p className="text-[11px] leading-relaxed text-ink-muted">
                        월급제 직원은 기본 휴게 0분으로 저장되며, 해당 월 출근
                        기록이 0건이어도 정산 대상에 포함됩니다.
                      </p>
                    </div>
                  )}

                  {/* Optional PII Section */}
                  <div className="space-y-3 border-t border-border-line pt-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-ink-primary">
                        연락처 · 계좌 (선택)
                      </span>
                      <span className="rounded bg-[#33362f] px-2 py-0.5 text-[11px] font-semibold text-[#c0c3b7]">
                        PII 격리 · 디스코드 미전송
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <label className="block">
                        <span className="text-xs font-semibold text-ink-muted">
                          연락처
                        </span>
                        <input
                          type="text"
                          name="phone"
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          maxLength={30}
                          placeholder="010-0000-0000"
                          className="mt-1 min-h-[42px] w-full rounded-[8px] border border-[#4a4f45] bg-[#1a1d19] px-3 text-sm text-ink-primary focus:border-accent-amber focus:outline-none"
                        />
                      </label>

                      <label className="block">
                        <span className="text-xs font-semibold text-ink-muted">
                          급여 계좌
                        </span>
                        <input
                          type="text"
                          name="bankAccount"
                          value={bankAccount}
                          onChange={(e) => setBankAccount(e.target.value)}
                          maxLength={60}
                          placeholder="은행명 · 계좌번호"
                          className="mt-1 min-h-[42px] w-full rounded-[8px] border border-[#4a4f45] bg-[#1a1d19] px-3 text-sm text-ink-primary focus:border-accent-amber focus:outline-none"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="sheet-actions">
                    <button
                      type="submit"
                      disabled={isCreating}
                      className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[10px] bg-accent-amber px-4 text-sm font-bold text-accent-amber-ink shadow-[inset_0_1px_0_#ffcf81] transition-colors hover:bg-accent-amber-hover disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isCreating
                        ? "직원 등록 및 초대 코드 발급 중…"
                        : "직원 등록 및 6자리 코드 발급"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Cream Floating Toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-[calc(76px+env(safe-area-inset-bottom))] left-1/2 z-50 w-max max-w-[90vw] -translate-x-1/2 rounded-[10px] bg-[#f1e8d1] px-4 py-2.5 text-sm font-bold text-[#28251e] shadow-xl md:bottom-6"
        >
          {toastMessage}
        </div>
      )}
    </div>
  );
}
