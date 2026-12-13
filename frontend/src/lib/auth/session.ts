import "server-only";

import { cache } from "react";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  readVerifiedForwardedSession,
  resolveSessionForwardSecret,
} from "@/lib/auth/forwarded-session";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getKstBusinessDate } from "@/lib/time/business-date";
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

export interface ResolvedProfileRecord {
  profile: ProfileIdentity;
  storeName: string;
}

export type ProfileLookupResult =
  | { ok: true; data: ResolvedProfileRecord | null }
  | { ok: false; message: string };

const PROFILE_LOOKUP_ERROR_MESSAGE =
  "계정 프로필을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.";

function extractStoreName(
  stores: { name: string } | { name: string }[] | null,
): string {
  if (!stores) return "송리단길 벌컥";
  if (Array.isArray(stores)) {
    return stores[0]?.name ?? "송리단길 벌컥";
  }
  return stores.name ?? "송리단길 벌컥";
}

export async function resolveProfileByAuthUserId(
  authUserId: string,
): Promise<ProfileLookupResult> {
  const admin = createSupabaseAdminClient();
  const { data, error } = await admin
    .from("profiles")
    .select("id, store_id, auth_user_id, name, role, is_active, stores(name)")
    .eq("auth_user_id", authUserId)
    .maybeSingle<ProfileRowWithStore>();

  if (error) {
    return {
      ok: false,
      message: PROFILE_LOOKUP_ERROR_MESSAGE,
    };
  }

  if (!data) {
    return { ok: true, data: null };
  }

  return {
    ok: true,
    data: {
      profile: {
        id: data.id,
        storeId: data.store_id,
        authUserId: data.auth_user_id,
        name: data.name,
        role: data.role,
        isActive: data.is_active,
      },
      storeName: extractStoreName(data.stores),
    },
  };
}

export const getAuthSessionState = cache(
  async (): Promise<AuthSessionState> => {
    try {
      const requestHeaders = await headers();
      // 서명 키가 없으면 null 이 돌아와 아래의 직접 확인 경로로 간다.
      const forwarded = await readVerifiedForwardedSession(
        requestHeaders,
        resolveSessionForwardSecret(),
      );
      if (forwarded) {
        return forwarded;
      }
    } catch {
      // Outside Next.js request header scope (e.g. unit tests) -> fall back safely.
    }

    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return { status: "unauthenticated" };
    }

    const lookup = await resolveProfileByAuthUserId(user.id);
    if (!lookup.ok) {
      return {
        status: "error",
        authUserId: user.id,
        message: lookup.message,
      };
    }

    if (!lookup.data) {
      return {
        status: "unlinked",
        authUserId: user.id,
        email: user.email ?? null,
      };
    }

    if (!lookup.data.profile.isActive) {
      return {
        status: "inactive",
        authUserId: user.id,
        profile: lookup.data.profile,
      };
    }

    return {
      status: "active",
      authUserId: user.id,
      profile: lookup.data.profile,
      storeName: lookup.data.storeName,
    };
  },
);

export type ActiveAuthSession = Extract<AuthSessionState, { status: "active" }>;

export async function requireActiveSession(): Promise<ActiveAuthSession> {
  const session = await getAuthSessionState();

  if (session.status === "unauthenticated") {
    redirect("/auth");
  }

  if (session.status === "error") {
    throw new Error(session.message);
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
