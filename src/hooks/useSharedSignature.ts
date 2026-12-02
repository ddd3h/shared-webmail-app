'use client';
import { useEffect, useMemo, useState, useCallback } from 'react';
import type * as Y from 'yjs';
import { SharedMeta, resolveSignature, resolveSigVisible, type SharedValues } from '@/lib/collab/shared-meta';

type Provider = { synced: boolean; once(ev: 'sync', cb: () => void): void; off(ev: 'sync', cb: () => void): void };

/**
 * The signature of a compose screen, and whether it shows.
 *
 * The only things that write what is shown: the shared doc (when there is one) and a person's choice (`choose`).
 * Our own signature (`setOwnSignature`, fetched at mount, may arrive at any time) is a fallback and a seed, never an overwrite.
 */
export function useSharedSignature(a: { ydoc: Y.Doc | null; provider: Provider | null; creatorSig: string | null; draftReady: boolean }) {
  const { ydoc, provider, creatorSig, draftReady } = a;
  const [own, setOwnSignature] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [localVisible, setLocalVisible] = useState(true);
  const [shared, setShared] = useState<SharedValues | null>(null);

  const meta = useMemo(() => (ydoc ? new SharedMeta(ydoc.getMap('meta')) : null), [ydoc]);

  // follow the shared values
  useEffect(() => {
    if (!meta) { setShared(null); return; }
    const read = () => setShared({ signature: meta.signature, sigVisible: meta.sigVisible });
    read();
    return meta.observe(read);
  }, [meta]);

  // seed once what is saved has arrived (the saved draft and the room's state): the creator's signature, else ours
  const seedValue = creatorSig ?? own;
  useEffect(() => {
    if (!meta || !seedValue || !draftReady || !provider) return;
    if (provider.synced) { meta.seedSignature(seedValue); return; }
    const t = setTimeout(() => meta.seedSignature(seedValue), 3000); // collaboration server unreachable
    const onSync = () => { clearTimeout(t); meta.seedSignature(seedValue); };
    provider.once('sync', onSync);
    return () => { clearTimeout(t); provider.off('sync', onSync); };
  }, [meta, provider, seedValue, draftReady]);

  const choose = useCallback((sig: string | null, visible: boolean) => {
    if (meta) {
      if (sig !== null) meta.setSignature(sig);
      meta.setSigVisible(visible);
    } else {
      if (sig !== null) setPicked(sig);
      setLocalVisible(visible);
    }
  }, [meta]);

  return {
    signature: resolveSignature({ shared, creator: creatorSig, own, picked }),
    sigVisible: resolveSigVisible({ shared, local: localVisible }),
    setOwnSignature,
    choose,
  };
}
