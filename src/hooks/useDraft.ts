'use client';
import { useEffect, useRef, useState, useCallback } from 'react';
import { noteDraftEvent } from '@/lib/editor-jump-ring';

export type DraftData = {
  mailbox_id?: string;
  thread_id?: string;
  to_raw?: string;
  cc_raw?: string;
  bcc_raw?: string;
  subject?: string;
  html_body?: string;
  text_body?: string;
  is_shared?: boolean;
};

/** dirty: typed since the last save (shown until the save starts, like Google Docs' "saving soon") */
export type DraftStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';

export type DraftConflict = {
  serverUpdatedAt: string;
  updatedByName: string | null;
};

const DEBOUNCE_MS = 1000;
/** Unbroken typing still saves this often (the debounce alone would wait for a pause), and a failed save is tried again after the same time. */
export const MAX_WAIT_MS = 5000;

export function useDraft(initialDraftId?: string, isShared?: boolean) {
  const [draftId, setDraftId] = useState<string | null>(initialDraftId || null);
  const [status, setStatus] = useState<DraftStatus>('idle');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [conflict, setConflict] = useState<DraftConflict | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<DraftData | null>(null);
  const savingRef = useRef(false);
  const savingPromiseRef = useRef<Promise<string | null> | null>(null);
  const draftIdRef = useRef<string | null>(initialDraftId || null);
  const mountedRef = useRef(true);
  const serverUpdatedAtRef = useRef<string | null>(null);
  const lastTypedAtRef = useRef<number>(0);
  const firstDirtyAtRef = useRef<number>(0); // when the oldest unsaved edit was made (0: none)
  const lastOkRef = useRef(true);
  // Newest data asked for while a save was in flight (only the latest matters).
  const queuedRef = useRef<DraftData | null>(null);
  const saveNowRef = useRef<(d: DraftData) => Promise<string | null>>(async () => null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      // Closing the composer inside the debounce window must not lose the last edit.
      if (pendingRef.current) {
        const data = pendingRef.current;
        pendingRef.current = null;
        void saveNowRef.current(data);
      }
    };
  }, []);

  // Follow externally-resolved draftId (e.g. ComposeForm resolves the shared
  // collaborative draft after mount). Without this the hook would keep its
  // initial null and POST a new (duplicate) draft on first save.
  useEffect(() => {
    if (initialDraftId && initialDraftId !== draftIdRef.current) {
      draftIdRef.current = initialDraftId;
      setDraftId(initialDraftId);
    }
  }, [initialDraftId]);

  const performSave = useCallback(async (data: DraftData): Promise<string | null> => {
    if (mountedRef.current) setStatus('saving');
    noteDraftEvent('ds'); // the caret-jump recorder shows saves in its timeline
    let ok = false;
    try {
      let id = draftIdRef.current;
      if (id) {
        const body: Record<string, unknown> = { ...data };
        // Shared collaborative drafts skip optimistic locking: the body is merged
        // by Yjs (CRDT) and the /yjs persist endpoint bumps updated_at constantly,
        // which would make client_updated_at perpetually stale and 409 forever.
        if (serverUpdatedAtRef.current && !isShared) body.client_updated_at = serverUpdatedAtRef.current;
        const res = await fetch(`/api/drafts/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        if (res.status === 409) {
          const json = await res.json();
          if (mountedRef.current) {
            setStatus('conflict');
            setConflict({ serverUpdatedAt: json.server_updated_at, updatedByName: json.updated_by_name });
          }
          return id;
        }
        if (!res.ok) { if (mountedRef.current) setStatus('error'); return id; }
        const json = await res.json();
        serverUpdatedAtRef.current = json.updated_at;
        ok = true;
        if (mountedRef.current) { setStatus('saved'); setSavedAt(new Date()); setConflict(null); }
      } else {
        const res = await fetch('/api/drafts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(data),
        });
        if (!res.ok) { if (mountedRef.current) setStatus('error'); return null; }
        const json = await res.json();
        id = json.id;
        draftIdRef.current = id ?? null;
        if (json.updated_at) serverUpdatedAtRef.current = json.updated_at;
        ok = true;
        if (id) noteDraftEvent('id');
        if (mountedRef.current) { setDraftId(id ?? null); setStatus('saved'); setSavedAt(new Date()); }
      }
      return id || null;
    } catch {
      if (mountedRef.current) setStatus('error');
      return draftIdRef.current;
    } finally {
      lastOkRef.current = ok;
      noteDraftEvent(ok ? 'do' : 'de');
    }
  }, [isShared]);

  // Coalesces concurrent callers onto the in-flight save instead of dropping
  // them, so ensureDraftId() can await an id that a keystroke-triggered save is
  // still creating.
  // While a save is in flight a newer request is queued (latest wins) and sent right after it, on the
  // id the first save created: the newer text is never dropped, and a second POST can never start.
  const saveNow = useCallback((data: DraftData): Promise<string | null> => {
    if (savingRef.current && savingPromiseRef.current) {
      queuedRef.current = data;
      return savingPromiseRef.current;
    }
    savingRef.current = true;
    const run = async (): Promise<string | null> => {
      let id = await performSave(data);
      while (queuedRef.current) {
        const next = queuedRef.current;
        queuedRef.current = null;
        id = (await performSave(next)) ?? id;
      }
      return id;
    };
    const promise = run().finally(() => {
      savingRef.current = false;
      savingPromiseRef.current = null;
    });
    savingPromiseRef.current = promise;
    return promise;
  }, [performSave]);
  saveNowRef.current = saveNow;

  // Returns a draft id that definitely exists server-side, creating the draft if
  // needed. Attachments upload to /api/drafts/[id]/attachments, so they can't be
  // saved before the draft row itself exists.
  const ensureDraftId = useCallback(async (data: DraftData): Promise<string | null> => {
    if (draftIdRef.current) return draftIdRef.current;
    return saveNow(data);
  }, [saveNow]);

  const scheduleSave = useCallback((data: DraftData) => {
    const t = Date.now();
    lastTypedAtRef.current = t;
    if (!firstDirtyAtRef.current) firstDirtyAtRef.current = t;
    pendingRef.current = data;
    if (mountedRef.current) setStatus(s => (s === 'conflict' ? s : 'dirty'));
    if (timerRef.current) clearTimeout(timerRef.current);
    // wait for a pause, but never longer than MAX_WAIT_MS since the first unsaved edit
    const wait = Math.max(0, Math.min(DEBOUNCE_MS, firstDirtyAtRef.current + MAX_WAIT_MS - t));
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      const d = pendingRef.current;
      if (!mountedRef.current || !d) return;
      pendingRef.current = null;
      firstDirtyAtRef.current = 0;
      void saveNowRef.current(d).then(() => {
        // a failed save keeps the text and tries again (offline, a server restart), unless something newer is already waiting
        if (!lastOkRef.current && mountedRef.current && !pendingRef.current && !timerRef.current) {
          pendingRef.current = d;
          firstDirtyAtRef.current = Date.now();
          timerRef.current = setTimeout(() => scheduleRef.current(d), MAX_WAIT_MS);
        }
      });
    }, wait);
  }, []);
  const scheduleRef = useRef<(d: DraftData) => void>(() => {});
  scheduleRef.current = scheduleSave;

  const stripBodyFromPending = useCallback(() => {
    if (pendingRef.current) {
      delete pendingRef.current.html_body;
      delete pendingRef.current.text_body;
    }
  }, []);

  const deleteDraft = useCallback(async () => {
    // Drop anything not saved yet, and wait for a save in flight: otherwise it could create the draft
    // again right after we delete it (a draft left behind after sending).
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    pendingRef.current = null;
    firstDirtyAtRef.current = 0;
    queuedRef.current = null;
    if (savingPromiseRef.current) await savingPromiseRef.current.catch(() => {});
    const id = draftIdRef.current;
    if (!id) return;
    await fetch(`/api/drafts/${id}`, { method: 'DELETE' }).catch(() => {});
    draftIdRef.current = null;
    if (mountedRef.current) { setDraftId(null); setStatus('idle'); }
  }, []);

  const initServerTimestamp = useCallback((iso: string) => {
    serverUpdatedAtRef.current = iso;
  }, []);

  const dismissConflict = useCallback(() => setConflict(null), []);

  return {
    draftId,
    status,
    savedAt,
    conflict,
    scheduleSave,
    saveNow,
    ensureDraftId,
    deleteDraft,
    stripBodyFromPending,
    initServerTimestamp,
    dismissConflict,
  };
}
