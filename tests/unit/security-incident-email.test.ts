import { describe, it, expect, vi } from 'vitest';

// The pure builders never query, but the module imports the shared prisma client at load time.
vi.mock('@/lib/db', () => ({ prisma: {} }));

import {
  buildIncidentEmail,
  buildTestEmail,
  parseIncidentTime,
  type IncidentEmailContext,
  type IncidentInput,
} from '@/lib/security-incident';
import type { NotifyConfigStatus } from '@/lib/notify-mail';

const config: NotifyConfigStatus = {
  configured: true,
  missing: [],
  host: 'smtp.example.com',
  port: 587,
  secure: false,
  user: 'notify@example.com',
  has_pass: true,
  from: 'no-reply@example.com',
  to: 'admin@example.com',
};

const input = (over: Partial<IncidentInput> = {}): IncidentInput => ({
  type: 'unauthorized_access',
  occurred_at: '2026-12-13T17:00',
  summary: '不正アクセスの疑いがあるため、関連アカウントの調査を開始しました。',
  data_categories: ['identity', 'credentials'],
  affected_count: 1234,
  actions_taken: '該当アカウントを停止しました。',
  end_all_sessions: false,
  engage_lockdown: false,
  ...over,
});

const context = (over: Partial<IncidentEmailContext> = {}): IncidentEmailContext => ({
  actor: { id: 'u-admin', name: '管理者 太郎', email: 'admin@example.com' },
  ip: '203.0.113.9',
  snapshot: {
    activeSessions: 3,
    totalUsers: 10,
    recentEvents: [
      {
        type: 'login_sweep',
        severity: 'alert',
        ip: '198.51.100.5',
        email: 'victim@example.com',
        detail: JSON.stringify({ attempts: 42 }),
        created_at: new Date('2026-12-13T07:00:00.000Z'),
      },
    ],
  },
  config,
  ...over,
});

describe('buildIncidentEmail', () => {
  it('includes the incident type, the report facts and the recent events', () => {
    const { subject, html } = buildIncidentEmail(
      input(),
      context({ sessionsEnded: 5, apiTokensRevoked: 3, rememberKeysCleared: 2, lockdown: { engaged: true, alreadyOn: false } })
    );

    expect(subject).toContain('セキュリティインシデント報告');
    expect(subject).toContain('不正アクセス（アカウント侵害の疑い）');

    expect(html).toContain('不正アクセスの疑いがあるため、関連アカウントの調査を開始しました。');
    expect(html).toContain('管理者 太郎');
    expect(html).toContain('admin@example.com');
    expect(html).toContain('氏名・連絡先');
    expect(html).toContain('パスワード・APIトークン・秘密鍵');
    expect(html).toContain('1,234人');
    expect(html).toContain('多数のアカウントを試行（スイーピング）');
    expect(html).toContain('全端末ログアウト（セッション 5件、APIトークン 3件、端末の自動ログイン 2件を失効）');
    // The recent-events table is in an unencrypted mail: the victim's address is masked.
    expect(html).toContain('v***@example.com');
    expect(html).not.toContain('victim@example.com');
  });

  it('contains the lockdown release command when the lockdown is engaged', () => {
    const { html } = buildIncidentEmail(input(), context({ lockdown: { engaged: true, alreadyOn: false } }));

    expect(html).toContain('scripts/lockdown.mjs release');
    expect(html).toContain('シャットアウトを解除するには');
  });

  it('escapes HTML in the summary', () => {
    const { html } = buildIncidentEmail(input({ summary: '<script>alert(1)</script>' }), context());

    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
  });
});

describe('parseIncidentTime', () => {
  it('treats a datetime-local value as Japan time (UTC+9)', () => {
    expect(parseIncidentTime('2026-12-13T17:00')?.toISOString()).toBe('2026-12-13T08:00:00.000Z');
  });

  it('returns null for a value that is not a date', () => {
    expect(parseIncidentTime('not-a-time')).toBeNull();
  });

  it('rejects an impossible date instead of rolling it over', () => {
    expect(parseIncidentTime('2026-02-31T10:00')).toBeNull();
    expect(parseIncidentTime('2026-12-13T24:00')).toBeNull();
  });

  it('returns null when no value is given', () => {
    expect(parseIncidentTime(undefined)).toBeNull();
  });
});

describe('buildTestEmail', () => {
  it('shows the recipient and makes clear that it is a test', () => {
    const { subject, html } = buildTestEmail(config);

    expect(subject).toContain('テスト');
    expect(html).toContain('admin@example.com');
    expect(html).toContain('テスト');
  });
});
