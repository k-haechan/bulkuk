import { getKstBusinessDate } from "@/lib/auth/staff";
import type { PayType, UserRole } from "@/types/auth";

export interface AdminPayTermSummary {
  effectiveFrom: string;
  payType: PayType;
  hourlyWage: number | null;
  monthlySalary: number | null;
  roundingUnit: number;
  defaultBreakMinutes: number;
}

export interface AdminStaffItem {
  id: string;
  name: string;
  role: UserRole;
  isActive: boolean;
  isLinked: boolean;
  employmentStartedOn: string | null;
  employmentEndedOn: string | null;
  phone: string | null;
  bankAccount: string | null;
  payTerm: AdminPayTermSummary | null;
  upcomingPayTerm: AdminPayTermSummary | null;
  activeInvite: {
    code: string;
    expiresAt: string;
  } | null;
  hasExpiredOrUsedInvite: boolean;
}

export interface AdminProfileRow {
  id: string;
  name: string;
  role: UserRole;
  is_active: boolean;
  auth_user_id: string | null;
  created_at: string;
}

export interface AdminPayProfileRow {
  profile_id: string;
  employment_started_on: string;
  employment_ended_on: string | null;
  phone: string | null;
  bank_account: string | null;
}

export interface AdminPayTermRow {
  profile_id: string;
  effective_from: string;
  pay_type: PayType;
  hourly_wage: number | null;
  monthly_salary: number | null;
  rounding_unit: number;
  default_break_minutes: number;
}

export interface AdminInviteCodeRow {
  profile_id: string;
  code: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

export interface QueryResponseLike<T> {
  data: T[] | null;
  error: { message: string } | null;
}

export type AdminStaffLoadResult =
  | { ok: true; staff: AdminStaffItem[] }
  | { ok: false; message: string };

const ROLE_ORDER: Record<UserRole, number> = {
  OWNER: 0,
  MANAGER: 1,
  CREW: 2,
};

function toPayTermSummary(term: AdminPayTermRow): AdminPayTermSummary {
  return {
    effectiveFrom: term.effective_from,
    payType: term.pay_type,
    hourlyWage: term.hourly_wage,
    monthlySalary: term.monthly_salary,
    roundingUnit: term.rounding_unit,
    defaultBreakMinutes: term.default_break_minutes,
  };
}

export function assembleAdminStaffList(
  responses: {
    profilesRes: QueryResponseLike<AdminProfileRow>;
    payProfilesRes: QueryResponseLike<AdminPayProfileRow>;
    payTermsRes: QueryResponseLike<AdminPayTermRow>;
    invitesRes: QueryResponseLike<AdminInviteCodeRow>;
  },
  nowMs: number,
  businessDate: string = getKstBusinessDate(new Date(nowMs)),
): AdminStaffLoadResult {
  if (
    responses.profilesRes.error ||
    responses.payProfilesRes.error ||
    responses.payTermsRes.error ||
    responses.invitesRes.error
  ) {
    return {
      ok: false,
      message:
        "직원 및 초대 코드 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }

  const profiles = responses.profilesRes.data ?? [];
  const payProfiles = responses.payProfilesRes.data ?? [];
  const payTerms = responses.payTermsRes.data ?? [];
  const invites = responses.invitesRes.data ?? [];

  const payProfileMap = new Map<string, AdminPayProfileRow>();
  for (const row of payProfiles) {
    payProfileMap.set(row.profile_id, row);
  }

  // Per M1 TRD Section 1.2: select the most recent term effective on or before `businessDate`.
  // Track the earliest future-dated term separately so future raises never masquerade as current pay.
  const currentTermMap = new Map<string, AdminPayTermRow>();
  const upcomingTermMap = new Map<string, AdminPayTermRow>();
  for (const row of payTerms) {
    if (row.effective_from <= businessDate) {
      const existing = currentTermMap.get(row.profile_id);
      if (!existing || row.effective_from > existing.effective_from) {
        currentTermMap.set(row.profile_id, row);
      }
    } else {
      const existingUpcoming = upcomingTermMap.get(row.profile_id);
      if (
        !existingUpcoming ||
        row.effective_from < existingUpcoming.effective_from
      ) {
        upcomingTermMap.set(row.profile_id, row);
      }
    }
  }

  const activeInviteMap = new Map<string, { code: string; expiresAt: string }>();
  const anyInviteSet = new Set<string>();
  for (const row of invites) {
    anyInviteSet.add(row.profile_id);
    if (
      !activeInviteMap.has(row.profile_id) &&
      row.used_at === null &&
      Date.parse(row.expires_at) > nowMs
    ) {
      activeInviteMap.set(row.profile_id, {
        code: row.code.trim(),
        expiresAt: row.expires_at,
      });
    }
  }

  const staff: AdminStaffItem[] = profiles
    .map((p): AdminStaffItem => {
      const payProfile =
        p.role === "OWNER" ? null : (payProfileMap.get(p.id) ?? null);
      const currentTerm =
        p.role === "OWNER" ? null : (currentTermMap.get(p.id) ?? null);
      const upcomingTerm =
        p.role === "OWNER" ? null : (upcomingTermMap.get(p.id) ?? null);

      return {
        id: p.id,
        name: p.name,
        role: p.role,
        isActive: p.is_active,
        isLinked: p.auth_user_id !== null,
        employmentStartedOn: payProfile?.employment_started_on ?? null,
        employmentEndedOn: payProfile?.employment_ended_on ?? null,
        phone: payProfile?.phone ?? null,
        bankAccount: payProfile?.bank_account ?? null,
        payTerm: currentTerm ? toPayTermSummary(currentTerm) : null,
        upcomingPayTerm: upcomingTerm ? toPayTermSummary(upcomingTerm) : null,
        activeInvite: activeInviteMap.get(p.id) ?? null,
        hasExpiredOrUsedInvite: anyInviteSet.has(p.id),
      };
    })
    .sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return ROLE_ORDER[a.role] - ROLE_ORDER[b.role];
    });

  return { ok: true, staff };
}
