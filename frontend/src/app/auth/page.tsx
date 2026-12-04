import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthOnboardingClient } from "@/components/auth/AuthOnboardingClient";
import { sanitizeNextPath } from "@/lib/auth/guards";
import { getAuthSessionState } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "계정 연결",
};

interface AuthPageProps {
  searchParams: Promise<{ error?: string; step?: string; next?: string }>;
}

export default async function AuthPage({ searchParams }: AuthPageProps) {
  const [session, params] = await Promise.all([
    getAuthSessionState(),
    searchParams,
  ]);
  const safeNextPath = sanitizeNextPath(params.next);

  if (session.status === "active") {
    redirect(safeNextPath);
  }

  if (session.status === "inactive") {
    redirect("/auth/inactive");
  }

  if (session.status === "error") {
    throw new Error(session.message);
  }

  const initialErrorMessage =
    params.error === "oauth_failed"
      ? "카카오 로그인을 완료하지 못했습니다. 다시 시도해 주세요."
      : params.error === "profile_lookup_failed"
        ? "계정 프로필을 확인하는 중 일시적인 오류가 발생했습니다. 잠시 후 다시 시도해 주세요."
        : null;

  return (
    <AuthOnboardingClient
      isAuthenticated={session.status === "unlinked"}
      initialErrorMessage={initialErrorMessage}
      nextPath={safeNextPath}
    />
  );
}
