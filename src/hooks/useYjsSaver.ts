'use client';
import { useEffect, useRef } from 'react';
import type * as Y from 'yjs';
import { YjsSaver } from '@/lib/collab/yjs-saver';
import { noteDraftEvent } from '@/lib/editor-jump-ring';

/** The bytes of exactly this view (a view into a bigger buffer would send the rest of it too). */
const exact = (b: Uint8Array): ArrayBuffer => (b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b.buffer : b.slice().buffer) as ArrayBuffer;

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
      put: (id, body, keepalive) => {
        noteDraftEvent('ys'); // the caret-jump recorder shows saves in its timeline
        return fetch(`/api/drafts/${id}/yjs`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: exact(body),
          keepalive,
        }).then(r => { noteDraftEvent(r.ok ? 'yo' : 'ye'); return r.ok; }, e => { noteDraftEvent('ye'); throw e; });
      },
      // the browser sends a beacon even after the page is gone (a normal request would be cut off)
      beacon: (id, body) => !!navigator.sendBeacon?.(`/api/drafts/${id}/yjs`, new Blob([exact(body)], { type: 'application/octet-stream' })),
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: t => clearTimeout(t as ReturnType<typeof setTimeout>),
    });
  }
  const saver = ref.current;

  useEffect(() => {
    if (!ydoc || !draftId) return;
    saver.attach(draftId, ydoc);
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
