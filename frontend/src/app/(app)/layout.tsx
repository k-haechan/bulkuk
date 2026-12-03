import { AppShell } from "@/components/shell/AppShell";
import { requireActiveSession } from "@/lib/auth/session";

export const dynamic = "force-dynamic";

export default async function AuthenticatedAppLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await requireActiveSession();

  return (
    <AppShell profile={session.profile} storeName={session.storeName}>
      {children}
    </AppShell>
  );
}
