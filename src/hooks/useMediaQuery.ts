'use client';
import { useCallback, useSyncExternalStore } from 'react';

/** True while the media query matches. False on the server and in the first paint of a page that came from it. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback((onChange: () => void) => {
    const list = window.matchMedia(query);
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  }, [query]);
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

/** The mail list and the mail are side by side: the same width as the `split:` variant (--breakpoint-split in globals.css). */
export const useSplitView = () => useMediaQuery('(min-width: 75rem)');
