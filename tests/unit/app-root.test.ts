// @vitest-environment node
import { describe, it, expect } from 'vitest';
import path from 'node:path';
import { resolveAppRoot } from '@/lib/app-root';

describe('resolveAppRoot', () => {
  it('APP_ROOT があればそれを使う', () => {
    expect(resolveAppRoot('/srv/app', '/srv/app/releases/abc')).toBe('/srv/app');
  });
  it('APP_ROOT が無く、cwd が .next/standalone なら2つ上（後ろ向き互換）', () => {
    expect(resolveAppRoot(undefined, path.join('/srv/app', '.next', 'standalone'))).toBe('/srv/app');
  });
  it('APP_ROOT が無く、cwd が releases/<名前> なら2つ上（current のリンク先）', () => {
    expect(resolveAppRoot(undefined, path.join('/srv/app', 'releases', 'abc123'))).toBe('/srv/app');
  });
  it('APP_ROOT が無ければ cwd（開発サーバー）', () => {
    expect(resolveAppRoot(undefined, '/home/me/app')).toBe('/home/me/app');
    expect(resolveAppRoot('', '/home/me/app')).toBe('/home/me/app');
  });
});
