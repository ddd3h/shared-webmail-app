'use client';
import MobileNav from '@/components/nav/MobileNav';
import Sidebar from '@/components/nav/Sidebar';
import { useNavUser } from '@/components/nav/useNavUser';
import { useAppBadge } from '@/hooks/useAppBadge';

// Side menu on wide screens, bottom bar + sheet on phones. Which entries exist depends on who is signed in.
export default function Nav() {
  const user = useNavUser();
  useAppBadge();
  return (
    <>
      <Sidebar user={user} />
      <MobileNav user={user} />
    </>
  );
}
