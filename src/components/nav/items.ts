// Everything the menus show, in one place. The side menu (wide screens) and the bottom bar + sheet (phones) build their menus from these lists.
// feature = the feature set(s) that make the entry usable (any one of them is enough). No feature = always shown.
import type { FeatureId } from '@/lib/features';
import { iconPath, type IconName } from '@/components/ui/icons';

export { iconPath };

export type NavItem = { href: string; label: string; hint?: string; icon: string; feature?: FeatureId | FeatureId[] };

const item = (href: string, label: string, icon: IconName, hint?: string, feature?: FeatureId | FeatureId[]): NavItem => ({ href, label, icon: iconPath(icon), hint, feature });

// On a phone ToDo lives in the menu sheet (the bottom bar keeps only mail, calendar and contacts)
export const TODO_ITEM = item('/todos', 'ToDo', 'todo', undefined, 'calendar');

export const SCHEDULED_ITEM = item('/scheduled', '予約送信', 'clock');

// The first block of the menu (メールと連絡帳は常に。カレンダーは機能セットしだい)
export const MAIN_ITEMS: NavItem[] = [
  item('/threads', 'メール', 'mail'),
  SCHEDULED_ITEM,
  item('/calendar', 'カレンダー', 'calendar', undefined, 'calendar'),
  TODO_ITEM,
  item('/contacts', '連絡帳', 'people'),
];

export const NOTIFICATIONS_ITEM = item('/notifications', '通知', 'bell');

// 「申請・給与」: everything about work and money
export const WORK_ITEMS: NavItem[] = [
  item('/work', '勤怠・給与', 'doc', '打刻・報告・給与明細・受取口座', 'work'),
  item('/expenses', '経費', 'wallet', '立替の申請と返金', 'expenses'),
  item('/trips', '出張', 'trip', '出張申請と日当の計算', 'expenses'),
  item('/payments', '振込申請', 'bank', '取引先への支払いの申請', 'payments'),
];
export const TRANSFERS_ITEM = item('/transfers', '振込データ', 'download', '全銀ファイルの作成（経理）', 'finance');
export const AUTOFLOW_ITEM = item('/autoflow', 'オートフロー', 'bolt', '報告書・経費・振込日の自動通知（経理）', 'finance');

// In the account menu (opened from the person's own name)
export const PROFILE_ITEM = item('/profile', 'プロフィール', 'user');
export const ADMIN_ITEM = item('/admin/settings', '管理', 'gear', 'ユーザー・メール・セキュリティ・各種設定');

// 「組織・人事」: the organisation chart and evaluations (everybody has at least their own evaluation)
export const ORG_ITEMS: NavItem[] = [
  item('/org', '組織', 'org', '部署・メンバー・役職', 'org'),
  item('/evaluations', '人事評価', 'star', '自己評価・メンバーの評価・結果', 'org'),
];
// Only for people who can decide on their team's requests
export const APPROVALS_ITEM = item('/approvals', 'チームの承認', 'check', 'メンバーの経費・出張の承認待ち', 'expenses');

/** Whether the account's feature set shows this entry (entries without a feature are always shown). */
export function showsItem(item: NavItem, features: readonly FeatureId[]): boolean {
  if (!item.feature) return true;
  const need = Array.isArray(item.feature) ? item.feature : [item.feature];
  return need.some(f => features.includes(f));
}


export const WORK_GROUP_LABEL = '申請・給与';
export const ORG_GROUP_LABEL = '組織・人事';

// 管理 is one place with several screens (/admin/settings, /admin/users, /admin/security ...): all of them light up its menu entry
export const isActivePath = (pathname: string, href: string) => (href === '/' ? pathname === '/' : href.startsWith('/admin/') ? pathname.startsWith('/admin') : pathname.startsWith(href));

export type NavAccess = { features: readonly FeatureId[]; isAdmin: boolean; isFinance: boolean; canApprove: boolean };

/** The entries of 「申請・給与」 and 「組織・人事」 this person has. An empty list means the whole group is left out. */
export function groupItems(user: NavAccess): { work: NavItem[]; org: NavItem[] } {
  return {
    work: [...WORK_ITEMS, ...(user.canApprove ? [APPROVALS_ITEM] : []), ...(user.isFinance ? [TRANSFERS_ITEM, AUTOFLOW_ITEM] : [])].filter(i => showsItem(i, user.features)),
    org: ORG_ITEMS.filter(i => showsItem(i, user.features)),
  };
}
