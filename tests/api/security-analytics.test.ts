import { describe, it, expect, vi, beforeEach } from 'vitest';
import { NextRequest, NextResponse } from 'next/server';

vi.mock('@/lib/db', () => ({
  prisma: {
    security_events: { findMany: vi.fn() },
    login_logs: { findMany: vi.fn() },
    ip_blocks: { findMany: vi.fn() },
    ip_block_history: { count: vi.fn() },
  },
}));
vi.mock('@/lib/finance-guard', () => ({
  adminActor: vi.fn(),
  forbidden: vi.fn(() => NextResponse.json({ error: 'forbidden' }, { status: 403 })),
}));
vi.mock('@/lib/security-settings', () => ({
  loadSecurityPolicy: vi.fn(),
}));

import { GET } from '@/app/api/admin/security/analytics/route';
import { prisma } from '@/lib/db';
import { adminActor } from '@/lib/finance-guard';
import { loadSecurityPolicy } from '@/lib/security-settings';

const db = prisma as any;
const req = (query = '') => new NextRequest(`http://localhost/api/admin/security/analytics${query}`);
const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);

const botRow = (over: Record<string, unknown> = {}) => ({
  id: 'ev-bot', type: 'bot_blocked', severity: 'info', ip: '203.0.113.9', email: null,
  detail: JSON.stringify({ kind: 'script', ua: 'curl/8.0', path: '/.env' }), created_at: hoursAgo(1), ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  (adminActor as any).mockResolvedValue({ id: 'u_admin' });
  (loadSecurityPolicy as any).mockResolvedValue({ trustedRules: ['198.51.100.0/24'] });
  db.security_events.findMany.mockResolvedValue([
    botRow(),
    botRow({ id: 'ev-old', type: 'login_sweep', severity: 'alert', ip: '192.0.2.20', created_at: hoursAgo(24 * 10), detail: null }),
    botRow({ id: 'ev-too-old', created_at: hoursAgo(24 * 100) }),
  ]);
  db.login_logs.findMany.mockResolvedValue([
    { ip_address: '203.0.113.9', email: 'victim@example.com', failure_reason: 'wrong_password', country: 'Japan', created_at: hoursAgo(2) },
    { ip_address: '192.0.2.21', email: 'other@example.com', failure_reason: 'wrong_password', country: 'Japan', created_at: hoursAgo(24 * 10) },
  ]);
  db.ip_blocks.findMany.mockResolvedValue([
    { ip: '203.0.113.9', source: 'auto' },
    { ip: '198.51.100.9', source: 'auto' }, // trusted address: an automatic block is kept but does not apply
    { ip: '192.0.2.3', source: 'manual' },
  ]);
  db.ip_block_history.count.mockResolvedValue(3);
});

describe('GET /api/admin/security/analytics', () => {
  it('管理者でなければ403', async () => {
    (adminActor as any).mockResolvedValue(null);
    const res = await GET(req());
    expect(res.status).toBe(403);
    expect(db.security_events.findMany).not.toHaveBeenCalled();
  });

  it('既定は7日で、現在期間と前期間を分けて集計する', async () => {
    const res = await GET(req());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.range.days).toBe(7);
    expect(body.daily).toHaveLength(7);
    expect(body.summary).toMatchObject({
      detections: 1, prev_detections: 1,
      bot_blocked: 1, scan_detected: 0,
      failed_logins: 1, prev_failed_logins: 1,
      attacker_ips: 1, blocked_now: 2,
      block_events: 0, prev_block_events: 0,
    });
    // trusted address's automatic block is excluded, manual block remains
    expect(body.blocks).toEqual({ active: 2, auto: 1, manual: 1, permanent: 3 });
    expect(body.top_ips[0]).toMatchObject({ ip: '203.0.113.9', detections: 1, failed_logins: 1, blocked: true });
    expect(body.recent).toHaveLength(1);
    expect(body.recent[0]).toMatchObject({ type: 'bot_blocked', detail: 'スクリプト・自動ツール · /.env · curl/8.0' });
  });

  it('days=30 なら30日分を返し、10日前のイベントも現在期間に入る', async () => {
    const res = await GET(req('?days=30'));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.range.days).toBe(30);
    expect(body.daily).toHaveLength(30);
    expect(body.summary.detections).toBe(2);
    expect(body.summary.failed_logins).toBe(2);
    expect(body.summary.attacker_ips).toBe(3);
  });

  it('不正なdaysは7日に戻す', async () => {
    const body = await (await GET(req('?days=999'))).json();
    expect(body.range.days).toBe(7);
    expect(body.daily).toHaveLength(7);
  });

  it('攻撃イベントの種類だけをDBから読む', async () => {
    await GET(req());
    const where = db.security_events.findMany.mock.calls[0][0].where;
    expect(where.type.in).toEqual(expect.arrayContaining(['bot_blocked', 'sweep_detected', 'login_sweep', 'session_ip_mismatch', 'ip_blocked']));
    expect(where.type.in).not.toContain('mfa_enabled');
    expect(where.created_at.gte).toBeInstanceOf(Date);
  });
});
