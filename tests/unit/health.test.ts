// @vitest-environment node
import { describe, it, expect } from 'vitest';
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
