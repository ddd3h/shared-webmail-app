import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import * as Y from 'yjs';
import { useSharedSignature } from '@/hooks/useSharedSignature';
import { SharedMeta } from '@/lib/collab/shared-meta';

type Cb = (s: boolean) => void;
function fakeProvider(synced: boolean) {
  const subs = new Set<Cb>();
  return {
    synced,
    on: (_: 'sync', cb: Cb) => { subs.add(cb); },
    off: (_: 'sync', cb: Cb) => { subs.delete(cb); },
    emit(s: boolean) { this.synced = s; [...subs].forEach(cb => cb(s)); },
  };
}
const metaOf = (d: Y.Doc) => new SharedMeta(d.getMap('meta'));
type Props = { ydoc: Y.Doc | null; provider: ReturnType<typeof fakeProvider> | null; creatorSig: string | null; draftReady: boolean; canSeed: boolean; localReady?: boolean };
const base: Props = { ydoc: null, provider: null, creatorSig: null, draftReady: true, canSeed: true };

afterEach(() => vi.useRealTimers());

describe('useSharedSignature', () => {
  it('B opens a draft A made: shows A’s signature, even when B’s own arrives last', () => {
    const doc = new Y.Doc(); metaOf(doc).seedSignature('A');
    const p = fakeProvider(true);
    const { result } = renderHook((props: Props) => useSharedSignature(props), { initialProps: { ...base, ydoc: doc, provider: p, creatorSig: 'A' } });
    expect(result.current.signature).toBe('A');
    act(() => result.current.setOwnSignature('B'));
    expect(result.current.signature).toBe('A');
    expect(metaOf(doc).signature).toBe('A');
  });

  it('seeds the creator’s signature, not ours, when nothing is stored yet', () => {
    const doc = new Y.Doc();
    const { result } = renderHook((props: Props) => useSharedSignature(props), { initialProps: { ...base, ydoc: doc, provider: fakeProvider(true), creatorSig: 'A' } });
    act(() => result.current.setOwnSignature('B'));
    expect(metaOf(doc).signature).toBe('A');
  });

  it('the creator has no signature (""): ours is never written into the shared doc', () => {
    const doc = new Y.Doc();
    const { result } = renderHook((props: Props) => useSharedSignature(props), { initialProps: { ...base, ydoc: doc, provider: fakeProvider(true), creatorSig: '' } });
    act(() => result.current.setOwnSignature('B'));
    expect(metaOf(doc).signature).toBeUndefined();
    expect(result.current.signature).toBe('');
  });

  it('the saved draft could not be read (canSeed false): nothing is seeded', () => {
    const doc = new Y.Doc();
    const { result } = renderHook((props: Props) => useSharedSignature(props), { initialProps: { ...base, ydoc: doc, provider: fakeProvider(true), canSeed: false } });
    act(() => result.current.setOwnSignature('B'));
    expect(metaOf(doc).signature).toBeUndefined();
  });

  it('waits for the room: sync(false) does not seed, sync(true) does', () => {
    const doc = new Y.Doc(); const p = fakeProvider(false);
    renderHook((props: Props) => useSharedSignature(props), { initialProps: { ...base, ydoc: doc, provider: p, creatorSig: 'A' } });
    act(() => p.emit(false));
    expect(metaOf(doc).signature).toBeUndefined();
    act(() => p.emit(true));
    expect(metaOf(doc).signature).toBe('A');
  });

  it('the room never answers: seeds after 3s', () => {
    vi.useFakeTimers();
    const doc = new Y.Doc();
    renderHook((props: Props) => useSharedSignature(props), { initialProps: { ...base, ydoc: doc, provider: fakeProvider(false), creatorSig: 'A' } });
    act(() => { vi.advanceTimersByTime(2999); });
    expect(metaOf(doc).signature).toBeUndefined();
    act(() => { vi.advanceTimersByTime(2); });
    expect(metaOf(doc).signature).toBe('A');
  });

  it('a pick is shared with the others and wins over the creator’s', () => {
    const doc = new Y.Doc();
    const { result } = renderHook((props: Props) => useSharedSignature(props), { initialProps: { ...base, ydoc: doc, provider: fakeProvider(true), creatorSig: 'A' } });
    act(() => result.current.choose('P', true));
    expect(result.current.signature).toBe('P');
    expect(metaOf(doc).signature).toBe('P');
    act(() => result.current.choose(null, false));
    expect(result.current.sigVisible).toBe(false);
  });

  it('the shared doc goes away: the signature and its visibility stay as they were', () => {
    const doc = new Y.Doc();
    const { result, rerender } = renderHook((props: Props) => useSharedSignature(props), { initialProps: { ...base, ydoc: doc, provider: fakeProvider(true), creatorSig: 'A' } as Props });
    act(() => result.current.choose('P', false));
    rerender({ ...base, ydoc: null, provider: null, creatorSig: 'A' });
    expect(result.current.signature).toBe('P');
    expect(result.current.sigVisible).toBe(false);
  });

  it('this browser’s saved copy is not merged yet: no seed until it is', () => {
    const doc = new Y.Doc();
    const { rerender } = renderHook((props: Props) => useSharedSignature(props), { initialProps: { ...base, ydoc: doc, provider: fakeProvider(true), creatorSig: 'A', localReady: false } as Props });
    expect(metaOf(doc).signature).toBeUndefined();
    rerender({ ...base, ydoc: doc, provider: fakeProvider(true), creatorSig: 'A', localReady: true });
    expect(metaOf(doc).signature).toBe('A');
  });

  it('the doc goes away: not one render shows our own signature instead', () => {
    const doc = new Y.Doc();
    const seen: string[] = [];
    const { result, rerender } = renderHook((props: Props) => { const r = useSharedSignature(props); seen.push(r.signature); return r; }, { initialProps: { ...base, ydoc: doc, provider: fakeProvider(true), creatorSig: 'A' } as Props });
    act(() => result.current.setOwnSignature('B'));
    act(() => result.current.choose('P', true));
    seen.length = 0;
    rerender({ ...base, ydoc: null, provider: null, creatorSig: 'A' });
    expect(new Set(seen)).toEqual(new Set(['P']));
  });

  it('not shared: our own signature, or the one picked', () => {
    const { result } = renderHook((props: Props) => useSharedSignature(props), { initialProps: base });
    act(() => result.current.setOwnSignature('B'));
    expect(result.current.signature).toBe('B');
    act(() => result.current.choose('P', true));
    expect(result.current.signature).toBe('P');
  });
});
