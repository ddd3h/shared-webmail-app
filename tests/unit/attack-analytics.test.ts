import { describe, it, expect } from 'vitest';
import {
  addDaysKey,
  analyticsWindows,
  buildAttackAnalytics,
  eventLabel,
  jstDateKey,
  parseDetail,
  summarizeAttackDetail,
  type AttackEventInput,
  type FailedLoginInput,
} from '@/lib/attack-analytics';

const now = new Date('2026-12-15T03:00:00Z'); // 2026-12-15 12:00 JST

const ev = (over: Partial<AttackEventInput> & Pick<AttackEventInput, 'type' | 'created_at'>): AttackEventInput => ({
  id: `ev-${Math.random().toString(36).slice(2)}`, severity: 'info', ip: null, email: null, detail: null, ...over,
});
const fail = (over: Partial<FailedLoginInput> & Pick<FailedLoginInput, 'created_at'>): FailedLoginInput => ({
  ip_address: '203.0.113.5', email: 'victim@example.com', failure_reason: 'wrong_password', country: 'Japan', ...over,
});

function sample() {
  const events: AttackEventInput[] = [
    ev({ type: 'bot_blocked', ip: '203.0.113.5', detail: JSON.stringify({ kind: 'script', ua: 'curl/8.0', path: '/.env' }), created_at: new Date('2026-12-14T14:59:59Z') }), // 12/14 23:59:59 JST
    ev({ type: 'bot_blocked', ip: '203.0.113.5', detail: JSON.stringify({ kind: 'script', ua: 'curl/8.0', path: '/.env' }), created_at: new Date('2026-12-14T15:00:00Z') }), // 12/15 00:00:00 JST
    ev({ type: 'sweep_detected', severity: 'alert', ip: '198.51.100.7', detail: JSON.stringify({ reason: 'unauthenticated_path_scan', path: '/wp-admin' }), created_at: new Date('2026-12-15T01:00:00Z') }),
    ev({ type: 'session_ip_mismatch', severity: 'warn', detail: JSON.stringify({ expected: '198.51.100.1', got: '198.51.100.2', path: '/threads' }), created_at: new Date('2026-12-13T10:00:00Z') }),
    ev({ type: 'ip_blocked', severity: 'alert', ip: '203.0.113.5', detail: JSON.stringify({ reason: 'bot' }), created_at: new Date('2026-12-14T15:00:01Z') }),
    ev({ type: 'mfa_enabled', ip: '192.0.2.99', created_at: new Date('2026-12-15T02:00:00Z') }), // account event: not an attack
    ev({ type: 'login_sweep', severity: 'alert', ip: '192.0.2.50', created_at: new Date('2026-12-05T00:00:00Z') }), // previous period
    ev({ type: 'bot_blocked', ip: '192.0.2.60', created_at: new Date('2026-12-01T00:00:00Z') }), // before both periods
  ];
  const failedLogins: FailedLoginInput[] = [
    fail({ ip_address: '203.0.113.5', email: 'Victim@Example.com', created_at: new Date('2026-12-14T20:00:00Z') }),
    fail({ ip_address: '198.51.100.7', email: 'victim@example.com', failure_reason: 'rate_limited_15m', country: null, created_at: new Date('2026-12-15T02:00:00Z') }),
    fail({ ip_address: '192.0.2.70', created_at: new Date('2026-12-05T01:00:00Z') }), // previous period
  ];
  return buildAttackAnalytics({
    now, days: 7, events, failedLogins,
    activeBlocks: [{ ip: '203.0.113.5', source: 'auto' }, { ip: '192.0.2.1', source: 'manual' }],
    permanentBlocks: 3,
  });
}

describe('日付の区切り（日本時間）', () => {
  it('UTCの15時が日本時間の翌日0時になる', () => {
    expect(jstDateKey(new Date('2026-12-14T14:59:59Z'))).toBe('2026-12-14');
    expect(jstDateKey(new Date('2026-12-14T15:00:00Z'))).toBe('2026-12-15');
  });
  it('日付キーを安全に前後に動かせる', () => {
    expect(addDaysKey('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDaysKey('2026-12-31', 1)).toBe('2027-01-01');
  });
  it('7日・30日の範囲と前期間の境界を返す', () => {
    const w = analyticsWindows(now, 7);
    expect(w.firstKey).toBe('2026-12-09');
    expect(w.from.toISOString()).toBe('2026-12-08T15:00:00.000Z');
    expect(w.prevFrom.toISOString()).toBe('2026-12-01T15:00:00.000Z');
    expect(w.prevTo.toISOString()).toBe('2026-12-08T15:00:00.000Z');
    expect(analyticsWindows(now, 30).firstKey).toBe('2026-11-16');
  });
});

describe('detail JSONの読み取りと表示', () => {
  it('壊れたJSON・配列・nullは空のオブジェクトとして扱う', () => {
    expect(parseDetail(null)).toEqual({});
    expect(parseDetail('not json')).toEqual({});
    expect(parseDetail('[1,2]')).toEqual({});
    expect(parseDetail('{"path":"/x"}')).toEqual({ path: '/x' });
  });
  it('イベントの内容を短く読める文にする', () => {
    expect(summarizeAttackDetail('bot_blocked', { kind: 'script', path: '/mcp', ua: 'python-httpx/0.28' })).toBe('スクリプト・自動ツール · /mcp · python-httpx/0.28');
    expect(summarizeAttackDetail('sweep_detected', { reason: 'unauthenticated_path_scan', path: '/.env' })).toBe('ログイン前のパス探索 · /.env');
    expect(summarizeAttackDetail('bad_origin', { origin: null, path: '/api/x' })).toBe('Origin: null · /api/x');
    expect(summarizeAttackDetail('session_ip_mismatch', { expected: 'a', got: 'b', path: '/threads' })).toBe('a → b · /threads');
    expect(summarizeAttackDetail('login_sweep', { distinct_accounts: 9 })).toBe('9アカウントを試行');
    expect(summarizeAttackDetail('login_country_blocked', { country: 'Japan' })).toBe('Japan');
    expect(eventLabel('reauth_failed')).toBe('再認証（本人確認）に失敗');
  });
});

describe('攻撃分析の集計', () => {
  it('攻撃イベントだけを数え、IPブロックは別に数える', () => {
    const a = sample();
    expect(a.summary).toMatchObject({
      detections: 4, prev_detections: 1,
      bot_blocked: 2, scan_detected: 1, login_attack_events: 0,
      failed_logins: 2, prev_failed_logins: 1,
      attacker_ips: 2, blocked_now: 2,
      block_events: 1, prev_block_events: 0,
    });
    expect(a.blocks).toEqual({ active: 2, auto: 1, manual: 1, permanent: 3 });
  });

  it('日別の集計は日本時間の日付で、7日分すべて0埋めする', () => {
    const a = sample();
    expect(a.daily.map(d => d.date)).toEqual(['2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15']);
    expect(a.daily.find(d => d.date === '2026-12-14')).toMatchObject({ bot: 1, scan: 0, session: 0 });
    expect(a.daily.find(d => d.date === '2026-12-15')).toMatchObject({ bot: 1, scan: 1, session: 0 });
    expect(a.daily.find(d => d.date === '2026-12-13')).toMatchObject({ session: 1 });
    expect(a.daily.find(d => d.date === '2026-12-09')).toMatchObject({ bot: 0, scan: 0, login: 0, web: 0, session: 0, other: 0 });
  });

  it('30日を選ぶと30日分の日別データになる', () => {
    const a = buildAttackAnalytics({ now, days: 30, events: [], failedLogins: [], activeBlocks: [], permanentBlocks: 0 });
    expect(a.daily).toHaveLength(30);
    expect(a.daily[0].date).toBe('2026-11-16');
    expect(a.daily[29].date).toBe('2026-12-15');
  });

  it('種類・パス・ボットの種類・ログイン失敗の内訳を返す', () => {
    const a = sample();
    expect(Object.fromEntries(a.by_type.map(r => [r.type, r.count]))).toEqual({ bot_blocked: 2, sweep_detected: 1, session_ip_mismatch: 1 });
    expect(a.by_type.find(r => r.type === 'bot_blocked')).toMatchObject({ label: 'ロボット（AI・クローラ・スクリプト）の接続を拒否', category: 'bot' });
    expect(a.top_paths).toEqual([
      { path: '/.env', count: 2 },
      { path: '/wp-admin', count: 1 },
    ]); // /threads from the session anomaly is not a probed path
    expect(a.bot_kinds).toEqual([{ kind: 'script', label: 'スクリプト・自動ツール', count: 2 }]);
    expect(a.login.top_accounts).toEqual([{ email: 'victim@example.com', count: 2, last_at: '2026-12-15T02:00:00.000Z' }]);
    expect(a.login.reasons).toEqual([
      { reason: 'rate_limited_15m', label: '試行回数の制限', count: 1 },
      { reason: 'wrong_password', label: 'パスワード違い', count: 1 },
    ]);
    expect(a.login.countries).toEqual([{ country: 'Japan', count: 1 }, { country: '不明', count: 1 }]);
  });

  it('攻撃元IPは検知とログイン失敗を合わせて並べ、ブロック中かも返す', () => {
    const a = sample();
    expect(a.top_ips).toEqual([
      { ip: '203.0.113.5', detections: 2, failed_logins: 1, total: 3, categories: ['bot'], last_at: '2026-12-14T20:00:00.000Z', blocked: true },
      { ip: '198.51.100.7', detections: 1, failed_logins: 1, total: 2, categories: ['scan'], last_at: '2026-12-15T02:00:00.000Z', blocked: false },
    ]);
  });

  it('最近の攻撃は新しい順で、内容の要約が付く', () => {
    const a = sample();
    expect(a.recent).toHaveLength(4);
    expect(a.recent.map(r => r.type)).toEqual(['sweep_detected', 'bot_blocked', 'bot_blocked', 'session_ip_mismatch']);
    expect(a.recent[0]).toMatchObject({ severity: 'alert', detail: 'ログイン前のパス探索 · /wp-admin' });
    expect(a.recent[1]).toMatchObject({ detail: 'スクリプト・自動ツール · /.env · curl/8.0' });
  });
});
