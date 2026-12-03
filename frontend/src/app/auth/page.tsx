import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthOnboardingClient } from "@/components/auth/AuthOnboardingClient";
import { getAuthSessionState } from "@/lib/auth/session";

export const metadata: Metadata = {
  title: "계정 연결",
};

interface AuthPageProps {
  searchParams: Promise<{ error?: string; step?: string }>;
}

export default async function AuthPage({ searchParams }: AuthPageProps) {
  const session = await getAuthSessionState();

  if (session.status === "active") {
    redirect("/");
  }

  if (session.status === "inactive") {
    redirect("/auth/inactive");
  }

  if (session.status === "error") {
    throw new Error(session.message);
  }

  const params = await searchParams;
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
    />
  );
}
