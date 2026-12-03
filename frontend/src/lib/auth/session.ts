import "server-only";

import { redirect } from "next/navigation";
import { getKstBusinessDate } from "@/lib/auth/staff";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { AuthSessionState, ProfileIdentity, UserRole } from "@/types/auth";

interface ProfileRowWithStore {
  id: string;
  store_id: string;
  auth_user_id: string | null;
  name: string;
  role: UserRole;
  is_active: boolean;
  stores: { name: string } | { name: string }[] | null;
}

function extractStoreName(
  stores: { name: string } | { name: string }[] | null,
): string {
  if (!stores) return "송리단길 벌컥";
  if (Array.isArray(stores)) {
    return stores[0]?.name ?? "송리단길 벌컥";
  }
  return stores.name ?? "송리단길 벌컥";
}

export async function resolveProfileByAuthUserId(authUserId: string): Promise<{
  profile: ProfileIdentity;
  storeName: string;
} | null> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("profiles")
    .select("id, store_id, auth_user_id, name, role, is_active, stores(name)")
    .eq("auth_user_id", authUserId)
    .maybeSingle<ProfileRowWithStore>();

  if (error || !data) {
    return null;
  }

  return {
    profile: {
      id: data.id,
      storeId: data.store_id,
      authUserId: data.auth_user_id,
      name: data.name,
      role: data.role,
      isActive: data.is_active,
    },
    storeName: extractStoreName(data.stores),
  };
}

export async function getAuthSessionState(): Promise<AuthSessionState> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return { status: "unauthenticated" };
  }

  const resolved = await resolveProfileByAuthUserId(user.id);
  if (!resolved) {
    return {
      status: "unlinked",
      authUserId: user.id,
      email: user.email ?? null,
    };
  }

  if (!resolved.profile.isActive) {
    return {
      status: "inactive",
      authUserId: user.id,
      profile: resolved.profile,
    };
  }

  return {
    status: "active",
    authUserId: user.id,
    profile: resolved.profile,
    storeName: resolved.storeName,
  };
}

export type ActiveAuthSession = Extract<AuthSessionState, { status: "active" }>;

export async function requireActiveSession(): Promise<ActiveAuthSession> {
  const session = await getAuthSessionState();

  if (session.status === "unauthenticated") {
    redirect("/auth");
  }

  if (session.status === "unlinked") {
    redirect("/auth?step=invite");
  }

  if (session.status === "inactive") {
    redirect("/auth/inactive");
  }

  return session;
}

export async function requireRole(
  allowedRoles: readonly UserRole[],
  redirectTo: string = "/?notice=forbidden",
): Promise<ActiveAuthSession> {
  const session = await requireActiveSession();
  if (!allowedRoles.includes(session.profile.role)) {
    redirect(redirectTo);
  }
  return session;
}

export async function hasTodayOpenShift(
  storeId: string,
  profileId: string,
): Promise<boolean> {
  const supabase = await createSupabaseServerClient();
  const businessDate = getKstBusinessDate();
  const { data, error } = await supabase
    .from("shifts")
    .select("id")
    .eq("store_id", storeId)
    .eq("profile_id", profileId)
    .eq("business_date", businessDate)
    .eq("is_open_shift", true)
    .eq("is_absent", false)
    .limit(1);

  if (error || !data) {
    return false;
  }

  return data.length > 0;
}
