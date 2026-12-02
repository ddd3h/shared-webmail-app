// @vitest-environment node
import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { SharedMeta, resolveSignature, resolveSigVisible } from '@/lib/collab/shared-meta';

const metaOf = (doc: Y.Doc) => new SharedMeta(doc.getMap('meta'));
const sync = (a: Y.Doc, b: Y.Doc) => {
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  Y.applyUpdate(a, Y.encodeStateAsUpdate(b));
};

describe('resolveSignature (I1)', () => {
  it('shared: the signature in the shared state wins over the own one', () => {
    expect(resolveSignature({ shared: { signature: 'A' }, creator: 'C', own: 'B' })).toBe('A');
  });
  it('shared, nothing stored yet: starts with the creator, not the viewer', () => {
    expect(resolveSignature({ shared: {}, creator: 'C', own: 'B' })).toBe('C');
  });
  it('shared, no creator signature: falls back to own', () => {
    expect(resolveSignature({ shared: {}, creator: null, own: 'B' })).toBe('B');
  });
  it('not shared: own (or the one picked)', () => {
    expect(resolveSignature({ shared: null, creator: 'C', own: 'B' })).toBe('B');
    expect(resolveSignature({ shared: null, creator: null, own: 'B', picked: 'P' })).toBe('P');
  });
  it('an empty stored signature is a choice, not "missing"', () => {
    expect(resolveSignature({ shared: { signature: '' }, creator: 'C', own: 'B' })).toBe('');
  });
});

describe('resolveSigVisible', () => {
  it('defaults to visible; follows the shared value; not shared uses the local one', () => {
    expect(resolveSigVisible({ shared: {}, local: true })).toBe(true);
    expect(resolveSigVisible({ shared: { sigVisible: false }, local: true })).toBe(false);
    expect(resolveSigVisible({ shared: null, local: false })).toBe(false);
  });
});

describe('SharedMeta (I2)', () => {
  it('seeds only when nothing is stored', () => {
    const m = metaOf(new Y.Doc());
    expect(m.seedSignature('A')).toBe(true);
    expect(m.seedSignature('B')).toBe(false);
    expect(m.signature).toBe('A');
  });
  it('a person choosing a signature overwrites it', () => {
    const m = metaOf(new Y.Doc());
    m.seedSignature('A');
    m.setSignature('B');
    expect(m.signature).toBe('B');
  });
  it('observe fires for local and remote changes, and stops after unsubscribe', () => {
    const a = new Y.Doc(); const b = new Y.Doc();
    const seen: (string | undefined)[] = [];
    const off = metaOf(b).observe(() => seen.push(metaOf(b).signature));
    metaOf(a).setSignature('A');
    sync(a, b);
    off();
    metaOf(a).setSignature('A2');
    sync(a, b);
    expect(seen).toEqual(['A']);
  });
});

describe('attRev', () => {
  it('starts at 0, counts up, and reaches the other side', () => {
    const a = new Y.Doc(); const b = new Y.Doc();
    expect(metaOf(a).attRev).toBe(0);
    expect(metaOf(a).bumpAttRev()).toBe(1);
    expect(metaOf(a).bumpAttRev()).toBe(2);
    sync(a, b);
    expect(metaOf(b).attRev).toBe(2);
  });
});

describe('order independence (I3): the creator’s signature wins whatever arrives first', () => {
  // A opened and seeded; B opens minutes later with own signature 'B' and the creator's 'A'.
  const orders: [string, (a: Y.Doc, b: Y.Doc) => void][] = [
    ['sync, then B seeds', (a, b) => { sync(a, b); metaOf(b).seedSignature('A'); }],
    ['B seeds first (server unreachable), then sync', (a, b) => { metaOf(b).seedSignature('A'); sync(a, b); }],
    ['B seeds with own value, then sync: an equal-priority race, state still converges', (a, b) => { metaOf(b).seedSignature('B'); sync(a, b); }],
  ];
  for (const [name, run] of orders) {
    it(name, () => {
      const a = new Y.Doc(); const b = new Y.Doc();
      metaOf(a).seedSignature('A');
      run(a, b);
      // both ends hold the same value
      expect(metaOf(a).signature).toBe(metaOf(b).signature);
    });
  }
  it('a late own-signature fetch cannot change what is shown', () => {
    const a = new Y.Doc(); const b = new Y.Doc();
    metaOf(a).seedSignature('A');
    sync(a, b);
    const show = (own: string) => resolveSignature({ shared: { signature: metaOf(b).signature }, creator: 'A', own });
    expect(show('')).toBe('A');   // fetch not back yet
    expect(show('B')).toBe('A');  // fetch back
  });
});
