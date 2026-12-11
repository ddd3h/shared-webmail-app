'use client';
import { useEffect, useRef, useState } from 'react';
import { APP_VERSION, VERSION_STORAGE_KEY, isNewerVersion } from '@/lib/app-version';

const SHOW_MS = 5000;

// Shown once per browser after the app moves to a newer build. The first visit only
// remembers the version; there is no update to announce yet.
export default function VersionNotice({ version = APP_VERSION }: { version?: string }) {
  const [from, setFrom] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    // React StrictMode runs effects twice in development; the localStorage write of
    // the first run would hide the notice from the second one.
    if (started.current || !version) return;
    started.current = true;

    let previous: string | null = null;
    try { previous = window.localStorage.getItem(VERSION_STORAGE_KEY); } catch { /* storage may be unavailable */ }
    try { window.localStorage.setItem(VERSION_STORAGE_KEY, version); } catch { /* same */ }
    if (!previous || previous === version || !isNewerVersion(version, previous)) return;
    setFrom(previous);
  }, [version]);

  // Kept in its own effect: StrictMode tears down and re-runs the effect above, which
  // would cancel a timer started there and leave this notice on screen forever.
  useEffect(() => {
    if (!from) return;
    const timer = setTimeout(() => setFrom(null), SHOW_MS);
    return () => clearTimeout(timer);
  }, [from]);

  if (!from) return null;
  return (
    <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4 md:bottom-8">
      <div className="tab-fade flex flex-wrap items-center justify-center gap-x-2 rounded-full bg-gray-900/95 px-5 py-3 text-sm text-white shadow-lg">
        <span>アップデートしました。v{version} になりました</span>
        <span className="text-xs text-gray-300">（v{from} から）</span>
      </div>
    </div>
  );
}
