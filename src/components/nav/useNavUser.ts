'use client';
import { useEffect, useState } from 'react';
import { forgetDeviceLogin } from '@/lib/device-key';
import { FEATURE_IDS, type FeatureId } from '@/lib/features';

// features = the working parts of the app this account may use (docs/38). Until the answer arrives everything is shown (same as before),
// then the menu is narrowed; the proxy blocks the pages themselves as well.
export type NavUser = { name: string; isAdmin: boolean; isFinance: boolean; canApprove: boolean; features: FeatureId[] };
const GUEST: NavUser = { name: '', isAdmin: false, isFinance: false, canApprove: false, features: [...FEATURE_IDS] };

// Who is looking: decides which menu entries exist (管理 for admins, 振込データ for finance staff, and the account's feature set).
export function useNavUser(): NavUser {
  const [user, setUser] = useState<NavUser>(GUEST);
  useEffect(() => {
    fetch('/api/work/me')
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (!d) return;
        setUser({
          name: d.name ?? '',
          isAdmin: d.role === 'admin',
          isFinance: !!d.is_finance,
          canApprove: !!d.can_approve,
          features: Array.isArray(d.features) ? d.features : [...FEATURE_IDS],
        });
      })
      .catch(() => {});
  }, []);
  return user;
}

export async function logout() {
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
  await forgetDeviceLogin(); // logging out is a decision: the installed app asks for the password next time
  window.location.href = '/login';
}
