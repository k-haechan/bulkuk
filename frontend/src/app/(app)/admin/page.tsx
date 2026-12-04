import type { Metadata } from "next";
import {
  AdminPanelClient,
  type AdminTabKey,
} from "@/components/admin/AdminPanelClient";
import {
  assembleAdminStaffList,
  type AdminInviteCodeRow,
  type AdminPayProfileRow,
  type AdminPayTermRow,
  type AdminProfileRow,
  type AdminStaffLoadResult,
} from "@/lib/admin/staff-list";
import { requireRole } from "@/lib/auth/session";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getKstBusinessDate } from "@/lib/time/business-date";

export const metadata: Metadata = {
  title: "매장 관리",
};

interface AdminPageProps {
  searchParams: Promise<{ tab?: string }>;
}

function parseAdminTab(raw: string | undefined): AdminTabKey {
  if (raw === "pay" || raw === "settings" || raw === "staff") {
    return raw;
  }
  return "staff";
}

async function loadAdminStaffData(
  storeId: string,
  businessDate: string,
): Promise<AdminStaffLoadResult> {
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
        // PII(phone, bank_account)는 클라이언트 RSC payload로 직렬화되지 않도록 조회하지 않는다.
        .select("profile_id, employment_started_on, employment_ended_on")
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

  return assembleAdminStaffList(
    {
      profilesRes: {
        data: (profilesRes.data as AdminProfileRow[] | null) ?? null,
        error: profilesRes.error,
      },
      payProfilesRes: {
        data: (payProfilesRes.data as AdminPayProfileRow[] | null) ?? null,
        error: payProfilesRes.error,
      },
      payTermsRes: {
        data: (payTermsRes.data as AdminPayTermRow[] | null) ?? null,
        error: payTermsRes.error,
      },
      invitesRes: {
        data: (invitesRes.data as AdminInviteCodeRow[] | null) ?? null,
        error: invitesRes.error,
      },
    },
    Date.now(),
    businessDate,
  );
}

export default async function AdminPage({ searchParams }: AdminPageProps) {
  const session = await requireRole(["OWNER"], "/?notice=forbidden");
  const params = await searchParams;
  const initialTab = parseAdminTab(params.tab);
  const businessDate = getKstBusinessDate();
  const loadResult = await loadAdminStaffData(
    session.profile.storeId,
    businessDate,
  );

  return (
    <AdminPanelClient
      storeName={session.storeName}
      staff={loadResult.ok ? loadResult.staff : []}
      loadError={loadResult.ok ? null : loadResult.message}
      defaultStartedOn={businessDate}
      initialTab={initialTab}
    />
  );
}
