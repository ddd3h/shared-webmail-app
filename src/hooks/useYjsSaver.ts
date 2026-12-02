'use client';
import { useEffect, useRef } from 'react';
import type * as Y from 'yjs';
import { YjsSaver } from '@/lib/collab/yjs-saver';

/**
 * Keeps one YjsSaver for the screen and ties it to the page: it saves when the draft has an id, and when the tab is hidden or the page goes away.
 * The caller tells it about the doc (`setDoc`), changes made here (`markUnsaved`) and what the server already has (`noteServerHas`).
 */
export function useYjsSaver(a: { ydoc: Y.Doc | null; draftId: string | null | undefined; getY: () => typeof Y | null }): YjsSaver {
  const { ydoc, draftId, getY } = a;
  const ref = useRef<YjsSaver | null>(null);
  if (!ref.current) {
    ref.current = new YjsSaver({
      getY,
      put: (id, body, keepalive) => fetch(`/api/drafts/${id}/yjs`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: body.buffer as ArrayBuffer,
        keepalive,
      }).then(r => r.ok),
      // the browser sends a beacon even after the page is gone (a normal request would be cut off)
      beacon: (id, body) => !!navigator.sendBeacon?.(`/api/drafts/${id}/yjs`, new Blob([body.buffer as ArrayBuffer], { type: 'application/octet-stream' })),
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: t => clearTimeout(t as ReturnType<typeof setTimeout>),
    });
  }
  const saver = ref.current;

  useEffect(() => {
    if (!ydoc || !draftId) return;
    saver.attach(draftId);
    // leaving: the tab is hidden (switched away, closed, the phone locked) or the page is unloaded
    const onHide = () => saver.flush(true);
    const onVisibility = () => { if (document.visibilityState === 'hidden') saver.flush(true); };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
      saver.detach();
    };
  }, [ydoc, draftId, saver]);

  return saver;
}
