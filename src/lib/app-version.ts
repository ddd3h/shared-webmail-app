// Baked into the bundle by next.config.js at build time (NEXT_PUBLIC_APP_VERSION).
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? '';
export const VERSION_STORAGE_KEY = 'app-version';

// "6.0.180" is newer than "6.0.179"; a new tag (5.0.0 after 4.2.199) also counts as newer.
export function isNewerVersion(next: string, previous: string): boolean {
  const parts = (v: string) => v.replace(/^v/i, '').split('.').map(n => Number.parseInt(n, 10) || 0);
  const a = parts(next);
  const b = parts(previous);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}
