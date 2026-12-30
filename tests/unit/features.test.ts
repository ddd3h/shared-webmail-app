// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  FEATURE_IDS, PRESET_DISABLED, disabledFeatures, enabledFeatures, canUseFeature, normalizeFeatureSettings,
  featureRuleFor, ruleAllows, featureForTokenScope, disabledScopeFeatures, type FeatureId,
} from '@/lib/features';

describe('account feature sets', () => {
  it('all = every feature, mail_only = none, mail_calendar = calendar only', () => {
    expect(enabledFeatures({ feature_preset: 'all' })).toEqual([...FEATURE_IDS]);
    expect(disabledFeatures({ feature_preset: 'all' })).toEqual([]);
    expect(enabledFeatures({ feature_preset: 'mail_only' })).toEqual([]);
    expect(disabledFeatures({ feature_preset: 'mail_only' })).toEqual([...FEATURE_IDS]);
    expect(enabledFeatures({ feature_preset: 'mail_calendar' })).toEqual(['calendar']);
    expect(disabledFeatures({ feature_preset: 'mail_calendar' })).toEqual(['work', 'expenses', 'payments', 'org', 'finance']);
  });

  it('custom uses the stored list (unknown names ignored, presets ignore the stored list)', () => {
    expect(disabledFeatures({ feature_preset: 'custom', feature_disabled: ['payments', 'bogus'] })).toEqual(['payments']);
    expect(enabledFeatures({ feature_preset: 'custom', feature_disabled: ['work'] })).toEqual(['calendar', 'expenses', 'payments', 'org', 'finance']);
    expect(canUseFeature({ feature_preset: 'custom', feature_disabled: ['work'] }, 'work')).toBe(false);
    expect(canUseFeature({ feature_preset: 'custom', feature_disabled: ['work'] }, 'calendar')).toBe(true);
    // プリセットは保存された一覧ではなく名前から決める
    expect(disabledFeatures({ feature_preset: 'mail_only', feature_disabled: [] })).toEqual([...FEATURE_IDS]);
    // 知らないプリセットは保存された一覧を尊重する
    expect(disabledFeatures({ feature_preset: 'unknown', feature_disabled: ['org'] })).toEqual(['org']);
  });

  it('has no feature in both a preset and its enabled list', () => {
    for (const preset of ['all', 'mail_calendar', 'mail_only'] as const) {
      for (const f of FEATURE_IDS) expect(PRESET_DISABLED[preset].includes(f)).toBe(preset !== 'all' && !(preset === 'mail_calendar' && f === 'calendar'));
    }
  });
});

describe('normalizeFeatureSettings (admin input)', () => {
  it('stores the list a preset stands for', () => {
    expect(normalizeFeatureSettings({ feature_preset: 'mail_only' })).toEqual({ feature_preset: 'mail_only', feature_disabled: [...FEATURE_IDS] });
    expect(normalizeFeatureSettings({ feature_preset: 'mail_calendar' })).toEqual({ feature_preset: 'mail_calendar', feature_disabled: ['work', 'expenses', 'payments', 'org', 'finance'] });
    expect(normalizeFeatureSettings({})).toEqual({ feature_preset: 'all', feature_disabled: [] });
    // プリセットのときは送られた一覧よりプリセットを優先する
    expect(normalizeFeatureSettings({ feature_preset: 'all', feature_disabled: ['work'] })).toEqual({ feature_preset: 'all', feature_disabled: [] });
  });

  it('custom keeps only known features in a fixed order and drops repeats', () => {
    expect(normalizeFeatureSettings({ feature_preset: 'custom', feature_disabled: ['finance', 'payments', 'finance'] }))
      .toEqual({ feature_preset: 'custom', feature_disabled: ['payments', 'finance'] });
    expect(normalizeFeatureSettings({ feature_preset: 'custom', feature_disabled: [] }))
      .toEqual({ feature_preset: 'custom', feature_disabled: [] });
  });

  it('refuses an unknown preset, a missing list for custom and unknown features', () => {
    expect(normalizeFeatureSettings({ feature_preset: 'nope' })).toBeNull();
    expect(normalizeFeatureSettings({ feature_preset: 'custom' })).toBeNull();
    expect(normalizeFeatureSettings({ feature_preset: 'custom', feature_disabled: 'work' })).toBeNull();
    expect(normalizeFeatureSettings({ feature_preset: 'custom', feature_disabled: ['work', 'root'] })).toBeNull();
  });
});

describe('featureRuleFor: which feature a path needs', () => {
  const cases: [string, FeatureId | null][] = [
    ['/calendar', 'calendar'], ['/calendar/2026', 'calendar'], ['/todos', 'calendar'], ['/api/todos', 'calendar'], ['/api/todos/t1', 'calendar'],
    ['/work', 'work'], ['/api/work/attendance', 'work'], ['/api/work/payslips/p1', 'work'], ['/api/work/users/u1', 'work'],
    ['/expenses', 'expenses'], ['/trips', 'expenses'], ['/api/expenses', 'expenses'], ['/api/expenses/reimbursements', 'expenses'], ['/api/trips/allowance-types', 'expenses'],
    ['/payments', 'payments'], ['/api/payments/vendors', 'payments'],
    ['/org', 'org'], ['/evaluations', 'org'], ['/api/org/layout', 'org'], ['/api/evaluations/cycles', 'org'], ['/api/year-end/export', 'org'],
    ['/transfers', 'finance'], ['/autoflow', 'finance'], ['/api/transfers/monthly', 'finance'], ['/api/zengin/settings', 'finance'],
    ['/api/autoflow/run', 'finance'], ['/api/freee/sync', 'finance'], ['/api/bank-accounts/u1', 'finance'],
    ['/approvals', 'expenses'], ['/api/approvals', 'expenses'],
    // 自分のアカウントまわりは機能セットに関係なく使える
    ['/api/work/me', null], ['/api/work/me/', null], ['/api/bank-accounts/me', null],
    ['/api/profile/year-end', null], ['/api/profile/units', null],
    // メール・連絡帳・通知・プロフィール・管理・その他
    ['/threads', null], ['/threads/demo_th_1', null], ['/scheduled', null], ['/contacts', null], ['/notifications', null],
    ['/profile', null], ['/profile/api-docs', null], ['/admin/users', null], ['/admin/security', null], ['/no-access', null],
    ['/', null], ['/api/users', null], ['/api/auth/session', null], ['/api/admin/settings', null], ['/api/token/expenses', null],
    // 似た名前の別のパスは巻き込まない
    ['/calendar-event', null], ['/workbench', null], ['/api/works', null],
  ];
  it.each(cases)('%s -> %s', (p, expected) => {
    const rule = featureRuleFor(p);
    expect(rule ? rule.anyOf : null).toEqual(expected ? [expected] : null);
  });

  it('decodes percent escapes like the router does (a bypass attempt still hits the rule)', () => {
    expect(featureRuleFor('/%65xpenses')).toEqual({ anyOf: ['expenses'] });
    expect(featureRuleFor('/api/%74odos')).toEqual({ anyOf: ['calendar'] });
    expect(featureRuleFor('/%ZZ/expenses')).toBeNull(); // malformed escape never throws
  });

  it('ruleAllows accepts when any of the listed features is enabled', () => {
    expect(ruleAllows(['expenses'], { anyOf: ['expenses', 'payments'] })).toBe(true);
    expect(ruleAllows(['payments'], { anyOf: ['expenses', 'payments'] })).toBe(true);
    expect(ruleAllows(['calendar'], { anyOf: ['expenses', 'payments'] })).toBe(false);
    expect(ruleAllows([], { anyOf: ['calendar'] })).toBe(false);
  });
});

describe('API token scopes follow the feature set', () => {
  it('maps scopes to features', () => {
    expect(featureForTokenScope('expenses')).toBe('expenses');
    expect(featureForTokenScope('trips')).toBe('expenses');
    expect(featureForTokenScope('nope')).toBeNull();
    expect(featureForTokenScope('mail')).toBeNull(); // mail cannot be switched off for an account
    expect(featureForTokenScope('mail_send')).toBeNull();
    expect(featureForTokenScope(null)).toBeNull();
  });

  it('lists the scopes that a feature set does not allow', () => {
    expect(disabledScopeFeatures(FEATURE_IDS, ['expenses', 'trips'])).toEqual([]);
    expect(disabledScopeFeatures(['calendar'], ['expenses', 'trips'])).toEqual(['expenses']);
    expect(disabledScopeFeatures(['payments'], ['expenses'])).toEqual(['expenses']);
    expect(disabledScopeFeatures([], ['mail', 'mail_send'])).toEqual([]);
  });
});

// ── 抜け漏れ防止: 画面・APIの追加時に、機能セットの扱いを決めずには通らない ─────────────────────
describe('every area of the app has decided its feature set', () => {
  const APP_ROOT = path.join(process.cwd(), 'src/app/(app)');
  const API_ROOT = path.join(process.cwd(), 'src/app/api');
  const topDirs = (p: string) => fs.readdirSync(p, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort();

  const PAGE_FEATURE: Record<string, FeatureId> = {
    approvals: 'expenses', autoflow: 'finance', calendar: 'calendar', evaluations: 'org', expenses: 'expenses',
    org: 'org', payments: 'payments', todos: 'calendar', transfers: 'finance', trips: 'expenses', work: 'work',
  };
  const PAGE_ALWAYS = ['admin', 'contacts', 'no-access', 'notifications', 'profile', 'scheduled', 'threads'];

  const API_FEATURE: Record<string, FeatureId> = {
    approvals: 'expenses', autoflow: 'finance', 'bank-accounts': 'finance', calendar: 'calendar', evaluations: 'org',
    expenses: 'expenses', freee: 'finance', org: 'org', payments: 'payments', todos: 'calendar', transfers: 'finance',
    trips: 'expenses', work: 'work', 'year-end': 'org', zengin: 'finance',
  };
  const API_ALWAYS = [
    'admin', 'ai', 'auth', 'contacts', 'cron', 'diag', 'drafts', 'health', 'mailboxes', 'mattermost', 'messages',
    'notifications', 'passkeys', 'profile', 'push', 'scheduled-sends', 'search', 'security', 'sender-icon', 'sso', 'threads',
    'token', 'user', 'users',
  ];

  it('covers every page area: restricted ones need their feature, the rest stay open', () => {
    const dirs = topDirs(APP_ROOT);
    expect(dirs).toEqual([...Object.keys(PAGE_FEATURE), ...PAGE_ALWAYS].sort());
    for (const [dir, feature] of Object.entries(PAGE_FEATURE)) {
      expect(featureRuleFor(`/${dir}`), `/${dir}`).toEqual({ anyOf: [feature] });
      expect(featureRuleFor(`/${dir}/some/page`), `/${dir}/some/page`).toEqual({ anyOf: [feature] });
    }
    for (const dir of PAGE_ALWAYS) {
      expect(featureRuleFor(`/${dir}`), `/${dir}`).toBeNull();
      expect(featureRuleFor(`/${dir}/some/page`), `/${dir}/some/page`).toBeNull();
    }
  });

  it('covers every API area (adding a new folder requires adding it here or to features.ts)', () => {
    const dirs = topDirs(API_ROOT);
    expect(dirs).toEqual([...Object.keys(API_FEATURE), ...API_ALWAYS].sort());
    for (const [dir, feature] of Object.entries(API_FEATURE)) {
      expect(featureRuleFor(`/api/${dir}`), `/api/${dir}`).toEqual({ anyOf: [feature] });
      expect(featureRuleFor(`/api/${dir}/some/route`), `/api/${dir}/some/route`).toEqual({ anyOf: [feature] });
    }
    for (const dir of API_ALWAYS) {
      expect(featureRuleFor(`/api/${dir}`), `/api/${dir}`).toBeNull();
      expect(featureRuleFor(`/api/${dir}/some/route`), `/api/${dir}/some/route`).toBeNull();
    }
  });

  it('the "own account" exemptions exist as real routes', () => {
    expect(fs.existsSync(path.join(API_ROOT, 'work/me/route.ts'))).toBe(true);
    expect(fs.existsSync(path.join(API_ROOT, 'bank-accounts/me/route.ts'))).toBe(true);
  });
});
