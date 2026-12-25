// アカウントごとに使える画面のまとまり（機能セット）。権限（管理者・経理担当・人事担当・承認）とは別に持ち、機能セットは画面を
// 「さらに絞る」だけ: 権限を広げることはない。管理者や経理担当でも「メールのみ」にすればメールしか使えない（管理画面は除く）。
// 画面（メニュー・直接のURL）とAPIの両方を、この1か所の対応表で判定する（proxy.ts）。 docs/38_feature_access.md
import type { ApiTokenScope } from '@/lib/api-token-scopes';

export const FEATURE_IDS = ['calendar', 'work', 'expenses', 'payments', 'org', 'finance'] as const;
export type FeatureId = (typeof FEATURE_IDS)[number];

export const FEATURE_LABEL: Record<FeatureId, string> = {
  calendar: '予定表（カレンダー・ToDo）',
  work: '勤怠・給与',
  expenses: '経費・出張',
  payments: '支払い・振込申請',
  org: '組織・人事評価',
  finance: '経理ツール（振込データ・オートフロー）',
};

export const FEATURE_HINT: Record<FeatureId, string> = {
  calendar: 'カレンダーとToDo',
  work: '打刻・報告・給与明細・受取口座',
  expenses: '経費申請・出張申請・承認・チームの承認',
  payments: '取引先への支払いの申請・定期支払い',
  org: '部署・メンバー・役職・人事評価',
  finance: '振込データ・オートフロー（経理担当・管理者向け）',
};

export const FEATURE_PRESETS = ['all', 'mail_calendar', 'mail_only', 'custom'] as const;
export type FeaturePreset = (typeof FEATURE_PRESETS)[number];
export type NamedPreset = Exclude<FeaturePreset, 'custom'>;

export const PRESET_LABEL: Record<FeaturePreset, string> = {
  all: 'すべて（標準）',
  mail_calendar: 'メールと予定表',
  mail_only: 'メールのみ',
  custom: 'カスタム',
};

/** プリセットが何をオフにするか。FEATURE_IDS を変えたらプリセットも自動で追従する。 */
export const PRESET_DISABLED: Record<NamedPreset, readonly FeatureId[]> = {
  all: [],
  mail_calendar: ['work', 'expenses', 'payments', 'org', 'finance'],
  mail_only: FEATURE_IDS,
};

export const isFeaturePreset = (v: unknown): v is FeaturePreset =>
  typeof v === 'string' && (FEATURE_PRESETS as readonly string[]).includes(v);

export const isFeatureId = (v: unknown): v is FeatureId =>
  typeof v === 'string' && (FEATURE_IDS as readonly string[]).includes(v);

/** users テーブルの feature_preset / feature_disabled を持つもの。 */
export type FeatureAccount = { feature_preset?: string | null; feature_disabled?: string[] | null };

/** このアカウントで使えない機能。プリセットは名前から計算し、カスタムだけ保存した一覧を使う。 */
export function disabledFeatures(account: FeatureAccount): FeatureId[] {
  const preset = account.feature_preset;
  if (preset === 'all' || preset === 'mail_calendar' || preset === 'mail_only') return [...PRESET_DISABLED[preset]];
  const off = new Set(account.feature_disabled ?? []);
  return FEATURE_IDS.filter(f => off.has(f));
}

/** このアカウントで使える機能（メニューと /api/work/me が使う）。 */
export function enabledFeatures(account: FeatureAccount): FeatureId[] {
  const off = new Set<string>(disabledFeatures(account));
  return FEATURE_IDS.filter(f => !off.has(f));
}

export function canUseFeature(account: FeatureAccount, feature: FeatureId): boolean {
  return !disabledFeatures(account).includes(feature);
}

export type FeatureSettings = { feature_preset: FeaturePreset; feature_disabled: FeatureId[] };

/**
 * 管理APIが受け取った値を保存できる形にする（おかしければ null）。
 * プリセットのときは、そのプリセットの中身を feature_disabled にも入れておく（あとでカスタムに切り替えたときの初期値）。
 */
export function normalizeFeatureSettings(input: { feature_preset?: unknown; feature_disabled?: unknown }): FeatureSettings | null {
  const preset = input.feature_preset ?? 'all';
  if (!isFeaturePreset(preset)) return null;
  if (preset !== 'custom') return { feature_preset: preset, feature_disabled: [...PRESET_DISABLED[preset]] };
  if (!Array.isArray(input.feature_disabled)) return null;
  if (!input.feature_disabled.every(isFeatureId)) return null;
  const wanted = new Set<FeatureId>(input.feature_disabled as FeatureId[]);
  return { feature_preset: 'custom', feature_disabled: FEATURE_IDS.filter(f => wanted.has(f)) };
}

// ── 画面・APIと機能の対応 ───────────────────────────────────────────────────────────────

/** そのパスに必要な機能。anyOf のどれか1つが使えればよい。null = 機能セットの対象外（メール・連絡帳・通知・プロフィール・管理など）。 */
export type FeatureRule = { anyOf: FeatureId[] };

const RULES: readonly [string, FeatureId[]][] = [
  ['/calendar', ['calendar']],
  ['/todos', ['calendar']],
  ['/api/calendar', ['calendar']],
  ['/api/todos', ['calendar']],

  ['/work', ['work']],
  ['/api/work', ['work']],

  ['/expenses', ['expenses']],
  ['/trips', ['expenses']],
  ['/api/expenses', ['expenses']],
  ['/api/trips', ['expenses']],

  ['/payments', ['payments']],
  ['/api/payments', ['payments']],

  ['/org', ['org']],
  ['/evaluations', ['org']],
  ['/api/org', ['org']],
  ['/api/evaluations', ['org']],
  ['/api/year-end', ['org']], // 年末調整の取りまとめ（組織・人事の画面）。自分の分は /api/profile/year-end

  ['/transfers', ['finance']],
  ['/autoflow', ['finance']],
  ['/api/transfers', ['finance']],
  ['/api/zengin', ['finance']],
  ['/api/autoflow', ['finance']],
  ['/api/freee', ['finance']],
  ['/api/bank-accounts', ['finance']],

  // チームの承認（メンバーの経費・出張の承認待ち）
  ['/approvals', ['expenses']],
  ['/api/approvals', ['expenses']],
];

/** 上の領域の中でも、自分のアカウントまわりだけで機能セットに関係なく使えるAPI。 */
const ALWAYS_ALLOWED = ['/api/work/me', '/api/bank-accounts/me'];

function safeDecode(p: string): string {
  try { return decodeURIComponent(p); } catch { return p; }
}

/** パスに必要な機能を返す（末尾の / は無視、%エンコードも解く）。対象外なら null。 */
export function featureRuleFor(pathname: string): FeatureRule | null {
  const p = safeDecode(pathname).replace(/\/+$/, '') || '/';
  if (ALWAYS_ALLOWED.some(a => p === a)) return null;
  for (const [prefix, anyOf] of RULES) {
    if (p === prefix || p.startsWith(prefix + '/')) return { anyOf };
  }
  return null;
}

export function ruleAllows(features: readonly FeatureId[], rule: FeatureRule): boolean {
  return rule.anyOf.some(f => features.includes(f));
}

// ── APIトークンのスコープと機能 ──────────────────────────────────────────────────────────

/** スコープが関係する機能。スコープを増やしたらここにも足す（足し忘れは型エラーになる）。null = どのアカウントでも使える（メールはオフにできない）。 */
export const TOKEN_SCOPE_FEATURE: Record<ApiTokenScope, FeatureId | null> = {
  expenses: 'expenses',
  trips: 'expenses',
  mail: null,
  mail_send: null,
};

export function featureForTokenScope(scope: string | null): FeatureId | null {
  return scope && Object.prototype.hasOwnProperty.call(TOKEN_SCOPE_FEATURE, scope)
    ? TOKEN_SCOPE_FEATURE[scope as ApiTokenScope]
    : null;
}

/** 選んだスコープのうち、このアカウントの機能セットでは使えないもの（トークンの発行・変更を断るため）。 */
export function disabledScopeFeatures(features: readonly FeatureId[], scopes: readonly string[]): FeatureId[] {
  const off = new Set<FeatureId>();
  for (const s of scopes) {
    const f = featureForTokenScope(s);
    if (f && !features.includes(f)) off.add(f);
  }
  return [...off];
}
