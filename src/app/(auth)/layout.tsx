import { redirect } from 'next/navigation';
import { getCurrentUser } from '@/lib/auth/session';

export const dynamic = 'force-dynamic';

// Checked against the database, not just the cookie, so a stale cookie cannot cause a redirect loop
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  if (user) redirect('/dashboard');
  return <>{children}</>;
}
