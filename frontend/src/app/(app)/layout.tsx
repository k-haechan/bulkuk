import { redirect } from "next/navigation";
import { AppShell } from "@/components/shell/AppShell";
import { SessionRetryCard } from "@/components/shell/SessionRetryCard";
import { getAuthSessionState } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function AuthenticatedAppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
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

  if (session.status === "error") {
    return (
      <SessionRetryCard
        title="계정 상태를 확인하지 못했습니다"
        message={session.message}
        fullScreen
      />
    );
  }

  return (
    <AppShell profile={session.profile} storeName={session.storeName}>
      {children}
    </AppShell>
  );
}
