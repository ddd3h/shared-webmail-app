import { Suspense } from 'react';
import type { ReactNode } from 'react';
import Main from '@/components/Main';
import Nav from '@/components/Nav';
import SessionKeeper from '@/components/SessionKeeper';
import IdleLogout from '@/components/IdleLogout';
import SessionGuard from '@/components/SessionGuard';
import VersionNotice from '@/components/VersionNotice';

// The menu reads the current address (usePathname), which is only known when a request comes in. It is wrapped in
// Suspense so everything else on the page can be prepared in advance; the empty column keeps the layout from jumping.
const NavPlaceholder = () => <div aria-hidden className="fixed inset-y-0 left-0 hidden w-14 border-r border-line bg-side md:block lg:w-54" />;

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SessionGuard />
      <SessionKeeper />
      <IdleLogout />
      <Suspense fallback={<NavPlaceholder />}><Nav /></Suspense>
      <VersionNotice />
      <Suspense fallback={null}>
        <Main>{children}</Main>
      </Suspense>
    </>
  );
}
