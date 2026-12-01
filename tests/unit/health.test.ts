// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { isLocalHealthCheck, HEALTH_PATH } from '@/lib/health';

describe('isLocalHealthCheck', () => {
  it('このマシンの中から（127.0.0.1 / ::1）の /api/health だけ', () => {
    expect(HEALTH_PATH).toBe('/api/health');
    expect(isLocalHealthCheck('/api/health', '127.0.0.1')).toBe(true);
    expect(isLocalHealthCheck('/api/health', '::1')).toBe(true);
    expect(isLocalHealthCheck('/api/health', '::ffff:127.0.0.1')).toBe(true);
  });
  it('外から（nginx 経由で本当のアドレスが分かる）の呼び出しは対象外', () => {
    expect(isLocalHealthCheck('/api/health', '203.0.113.5')).toBe(false);
    expect(isLocalHealthCheck('/api/health', 'unknown')).toBe(false);
  });
  it('ほかのパスは対象外', () => {
    expect(isLocalHealthCheck('/login', '127.0.0.1')).toBe(false);
    expect(isLocalHealthCheck('/api/health/x', '127.0.0.1')).toBe(false);
    expect(isLocalHealthCheck('/api/healthz', '127.0.0.1')).toBe(false);
  });
});

const queryRaw = vi.hoisted(() => vi.fn());
vi.mock('@/lib/db', () => ({ prisma: { $queryRaw: queryRaw } }));

describe('GET /api/health', () => {
  it('DB に繋がれば 200 で ok: true と、答えた版の build を返す', async () => {
    queryRaw.mockResolvedValue([{ '?column?': 1 }]);
    const { GET } = await import('@/app/api/health/route');
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect('build' in body).toBe(true);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });
  it('DB に繋がらなければ 503 で ok: false', async () => {
    queryRaw.mockRejectedValue(new Error('down'));
    const { GET } = await import('@/app/api/health/route');
    const res = await GET();
    expect(res.status).toBe(503);
    expect((await res.json()).ok).toBe(false);
  });
});
