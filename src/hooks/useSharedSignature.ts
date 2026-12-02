'use client';
import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import type * as Y from 'yjs';
import { SharedMeta, resolveSignature, resolveSigVisible, type SharedValues } from '@/lib/collab/shared-meta';

type Provider = {
  synced: boolean;
  on(ev: 'sync', cb: (synced: boolean) => void): void;
  off(ev: 'sync', cb: (synced: boolean) => void): void;
};

const read = (m: SharedMeta): SharedValues => ({ signature: m.signature, sigVisible: m.sigVisible });

/**
 * The signature of a compose screen, and whether it shows.
 *
 * The only things that write what is shown: the shared doc (when there is one) and a person's choice (`choose`).
 * Our own signature (`setOwnSignature`, fetched at mount, may arrive at any time) is a fallback and a seed, never an overwrite.
 *
 * `creatorSig`: the signature of the person who made the draft; '' = known to have none, null = not known.
 * `canSeed`: false while what is saved could not be read (so we do not put our own signature where the creator's belongs).
 * `localReady`: this browser's own saved copy of the doc has been merged in (false while it is still being read).
 */
export function useSharedSignature(a: { ydoc: Y.Doc | null; provider: Provider | null; creatorSig: string | null; draftReady: boolean; canSeed: boolean; localReady?: boolean }) {
  const { ydoc, provider, creatorSig, draftReady, canSeed, localReady = true } = a;
  const [own, setOwnSignature] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [localVisible, setLocalVisible] = useState(true);
  const meta = useMemo(() => (ydoc ? new SharedMeta(ydoc.getMap('meta')) : null), [ydoc]);

  // the shared values, read in the same render the doc appears in (no frame showing our own signature first)
  const [snap, setSnap] = useState<{ meta: SharedMeta; values: SharedValues } | null>(null);
  const shared: SharedValues | null = !meta ? null : snap?.meta === meta ? snap.values : read(meta);
  useEffect(() => {
    if (!meta) return;
    const update = () => setSnap({ meta, values: read(meta) });
    update();
    return meta.observe(update);
  }, [meta]);

  // the doc goes away (From left the shared mailbox): keep what was shown instead of falling back to our own
  const lastShared = useRef<SharedValues | null>(null);
  lastShared.current = shared ?? lastShared.current;
  useEffect(() => {
    if (meta || !lastShared.current) return;
    const last = lastShared.current;
    lastShared.current = null;
    if (last.signature !== undefined) setPicked(last.signature);
    if (last.sigVisible !== undefined) setLocalVisible(last.sigVisible);
  }, [meta]);

  // seed once what is saved has arrived (the saved draft and the room's state): the creator's signature, else the one picked, else ours
  const seedValue = creatorSig ?? picked ?? own;
  useEffect(() => {
    if (!meta || !seedValue || !draftReady || !canSeed || !localReady || !provider) return;
    if (provider.synced) { meta.seedSignature(seedValue); return; }
    const done = () => { clearTimeout(t); provider.off('sync', onSync); };
    const t = setTimeout(() => { done(); meta.seedSignature(seedValue); }, 3000); // collaboration server unreachable
    const onSync = (synced: boolean) => { if (!synced) return; done(); meta.seedSignature(seedValue); };
    provider.on('sync', onSync);
    return done;
  }, [meta, provider, seedValue, draftReady, canSeed, localReady]);

  const choose = useCallback((sig: string | null, visible: boolean) => {
    if (meta) {
      if (sig !== null) meta.setSignature(sig);
      meta.setSigVisible(visible);
    } else {
      if (sig !== null) setPicked(sig);
      setLocalVisible(visible);
    }
  }, [meta]);

  // in the render where the doc has just gone, the carried-over values are not in `picked` yet
  const carried = !meta ? lastShared.current : null;
  return {
    signature: resolveSignature({ shared, creator: creatorSig, own, picked: carried?.signature ?? picked }),
    sigVisible: resolveSigVisible({ shared, local: carried?.sigVisible ?? localVisible }),
    setOwnSignature,
    choose,
  };
}
