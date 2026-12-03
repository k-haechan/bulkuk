import type { Metadata } from "next";
import {
  AdminPanelClient,
  type AdminStaffItem,
  type AdminTabKey,
} from "@/components/admin/AdminPanelClient";
import { requireRole } from "@/lib/auth/session";
import { getKstBusinessDate } from "@/lib/auth/staff";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { PayType, UserRole } from "@/types/auth";

export const metadata: Metadata = {
  title: "매장 관리",
};

interface ProfileRow {
  id: string;
  name: string;
  role: UserRole;
  is_active: boolean;
  auth_user_id: string | null;
  created_at: string;
}

interface PayProfileRow {
  profile_id: string;
  employment_started_on: string;
  employment_ended_on: string | null;
  phone: string | null;
  bank_account: string | null;
}

interface PayTermRow {
  profile_id: string;
  effective_from: string;
  pay_type: PayType;
  hourly_wage: number | null;
  monthly_salary: number | null;
  rounding_unit: number;
  default_break_minutes: number;
}

interface InviteCodeRow {
  profile_id: string;
  code: string;
  expires_at: string;
  used_at: string | null;
  created_at: string;
}

interface AdminPageProps {
  searchParams: Promise<{ tab?: string }>;
}

const ROLE_ORDER: Record<UserRole, number> = {
  OWNER: 0,
  MANAGER: 1,
  CREW: 2,
};

function parseAdminTab(raw: string | undefined): AdminTabKey {
  if (raw === "pay" || raw === "settings" || raw === "staff") {
    return raw;
  }
  return "staff";
}

async function loadAdminStaffData(storeId: string): Promise<AdminStaffItem[]> {
  const supabase = await createSupabaseServerClient();

  const [profilesRes, payProfilesRes, payTermsRes, invitesRes] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("id, name, role, is_active, auth_user_id, created_at")
        .eq("store_id", storeId)
        .order("created_at", { ascending: true }),
      supabase
        .from("employee_pay_profiles")
        .select(
          "profile_id, employment_started_on, employment_ended_on, phone, bank_account",
        )
        .eq("store_id", storeId),
      supabase
        .from("employee_pay_terms")
        .select(
          "profile_id, effective_from, pay_type, hourly_wage, monthly_salary, rounding_unit, default_break_minutes",
        )
        .eq("store_id", storeId)
        .order("effective_from", { ascending: false }),
      supabase
        .from("invite_codes")
        .select("profile_id, code, expires_at, used_at, created_at")
        .eq("store_id", storeId)
        .order("created_at", { ascending: false }),
    ]);

  const profiles = (profilesRes.data ?? []) as ProfileRow[];
  const payProfiles = (payProfilesRes.data ?? []) as PayProfileRow[];
  const payTerms = (payTermsRes.data ?? []) as PayTermRow[];
  const invites = (invitesRes.data ?? []) as InviteCodeRow[];

  const payProfileMap = new Map<string, PayProfileRow>();
  for (const row of payProfiles) {
    payProfileMap.set(row.profile_id, row);
  }

  const latestTermMap = new Map<string, PayTermRow>();
  for (const row of payTerms) {
    if (!latestTermMap.has(row.profile_id)) {
      latestTermMap.set(row.profile_id, row);
    }
  }

  const nowMs = Date.now();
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

  return profiles
    .map((p): AdminStaffItem => {
      const payProfile =
        p.role === "OWNER" ? null : (payProfileMap.get(p.id) ?? null);
      const term =
        p.role === "OWNER" ? null : (latestTermMap.get(p.id) ?? null);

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
        payTerm: term
          ? {
              effectiveFrom: term.effective_from,
              payType: term.pay_type,
              hourlyWage: term.hourly_wage,
              monthlySalary: term.monthly_salary,
              roundingUnit: term.rounding_unit,
              defaultBreakMinutes: term.default_break_minutes,
            }
          : null,
        activeInvite: activeInviteMap.get(p.id) ?? null,
        hasExpiredOrUsedInvite: anyInviteSet.has(p.id),
      };
    })
    .sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return ROLE_ORDER[a.role] - ROLE_ORDER[b.role];
    });
}

export default async function AdminPage({ searchParams }: AdminPageProps) {
  const session = await requireRole(["OWNER"], "/?notice=forbidden");
  const params = await searchParams;
  const initialTab = parseAdminTab(params.tab);
  const staff = await loadAdminStaffData(session.profile.storeId);

  return (
    <AdminPanelClient
      storeName={session.storeName}
      staff={staff}
      defaultStartedOn={getKstBusinessDate()}
      initialTab={initialTab}
    />
  );
}
