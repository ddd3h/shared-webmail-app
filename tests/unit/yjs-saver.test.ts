// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { YjsSaver, type SaverDeps } from '@/lib/collab/yjs-saver';

function setup(opts: { putOk?: boolean; putThrows?: boolean; beacon?: boolean } = {}) {
  let t = 10_000; // not 0: a clock that starts at 0 must work too
  const timers: { fn: () => void; at: number; id: number }[] = [];
  let nextId = 1;
  const puts: { draftId: string; body: Uint8Array; keepalive: boolean }[] = [];
  const beacons: string[] = [];
  const deps: SaverDeps = {
    getY: () => Y,
    put: async (draftId, body, keepalive) => { puts.push({ draftId, body, keepalive }); if (opts.putThrows) throw new Error('network'); return opts.putOk ?? true; },
    beacon: (draftId) => { beacons.push(draftId); return opts.beacon ?? true; },
    now: () => t,
    setTimer: (fn, ms) => { const id = nextId++; timers.push({ fn, at: t + ms, id }); return id; },
    clearTimer: (id) => { const i = timers.findIndex(x => x.id === id); if (i >= 0) timers.splice(i, 1); },
  };
  const advance = (ms: number) => {
    t += ms;
    for (;;) {
      const due = timers.filter(x => x.at <= t).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      timers.splice(timers.indexOf(due), 1);
      due.fn();
    }
  };
  const doc = new Y.Doc();
  const saver = new YjsSaver(deps);
  saver.setDoc(doc);
  const type = (s: string) => { doc.getText('t').insert(0, s); saver.markUnsaved(); };
  return { saver, doc, puts, beacons, advance, type, timers };
}
const flushMicrotasks = () => new Promise(r => setTimeout(r, 0));

describe('YjsSaver', () => {
  it('saves 2s after the last change, once', async () => {
    const s = setup();
    s.saver.attach('d1', s.doc);
    s.type('a'); s.advance(1500); s.type('b'); s.advance(1500);
    expect(s.puts).toHaveLength(0);
    s.advance(600);
    await flushMicrotasks();
    expect(s.puts).toHaveLength(1);
    expect(s.puts[0].draftId).toBe('d1');
  });

  it('typing without a 2s pause: nothing saved until 8s have passed, then the next change saves at once', () => {
    const s = setup();
    s.saver.attach('d1', s.doc);
    for (let i = 0; i < 8; i++) { s.type('x'); s.advance(1000); } // 8s, never idle for 2s
    expect(s.puts).toHaveLength(0);
    s.type('x'); s.advance(0);
    expect(s.puts).toHaveLength(0); // exactly 8s is not over the limit
    s.advance(1); s.type('x'); s.advance(0);
    expect(s.puts).toHaveLength(1);
  });

  it('a change made before the draft has an id is saved when it gets one', async () => {
    const s = setup();
    s.type('early'); s.advance(5000);
    expect(s.puts).toHaveLength(0);
    s.saver.attach('d1', s.doc); s.advance(2100);
    await flushMicrotasks();
    expect(s.puts).toHaveLength(1);
  });

  it('sends only what the server does not have yet', async () => {
    const s = setup();
    s.saver.attach('d1', s.doc);
    s.type('first'); s.advance(2100); await flushMicrotasks();
    s.type('second'); s.advance(2100); await flushMicrotasks();
    const server = new Y.Doc();
    Y.applyUpdate(server, s.puts[0].body);
    Y.applyUpdate(server, s.puts[1].body);
    expect(server.getText('t').toString()).toBe(s.doc.getText('t').toString());
    expect(s.puts[1].body.byteLength).toBeLessThan(s.puts[0].body.byteLength + 20);
  });

  it('after noteServerHas, the first save leaves out what the server already had', async () => {
    const base = new Y.Doc(); base.getText('t').insert(0, 'server text');
    const update = Y.encodeStateAsUpdate(base);
    const s = setup();
    Y.applyUpdate(s.doc, update);
    s.saver.noteServerHas('d1', update);
    s.saver.attach('d1', s.doc);
    s.type('!');
    s.advance(2100); await flushMicrotasks();
    const only = new Y.Doc(); Y.applyUpdate(only, s.puts[0].body);
    expect(only.getText('t').toString()).not.toContain('server text');
  });

  it('a failed save (refused, or the request itself failed) is sent again with the next change', async () => {
    for (const mode of ['refused', 'throws'] as const) {
      const s = setup({ putOk: false, putThrows: mode === 'throws' });
      s.saver.attach('d1', s.doc);
      s.type('a'); s.advance(2100); await flushMicrotasks();
      expect(s.saver.hasUnsaved).toBe(true);
      s.type('b'); s.advance(2100); await flushMicrotasks();
      expect(s.puts).toHaveLength(2);
    }
  });

  it('the doc is swapped (From changed): edits on the old doc go to its own draft, not the new doc to the old draft', async () => {
    const s = setup();
    s.saver.attach('d1', s.doc);
    s.type('old');
    const next = new Y.Doc();
    s.saver.setDoc(next);          // the new doc is made first ...
    s.saver.detach();              // ... then the old effect cleans up
    await flushMicrotasks();
    expect(s.puts).toHaveLength(1);
    const server = new Y.Doc(); Y.applyUpdate(server, s.puts[0].body);
    expect(server.getText('t').toString()).toBe('old');
    expect(s.puts[0].draftId).toBe('d1');
  });

  it('a late failure of the old doc does not mark the new doc unsaved', async () => {
    const s = setup({ putOk: false });
    s.saver.attach('d1', s.doc);
    s.type('old');
    s.saver.flush(false);
    const next = new Y.Doc();
    s.saver.setDoc(next);
    await flushMicrotasks();
    expect(s.saver.hasUnsaved).toBe(false);
  });

  it('a changed draft id sends the full state; nothing unsaved after detach means nothing sent', async () => {
    const s = setup();
    s.saver.attach('d1', s.doc);
    s.type('a'); s.advance(2100); await flushMicrotasks();
    s.saver.detach();
    s.saver.attach('d2', s.doc);
    s.type('b'); s.advance(2100); await flushMicrotasks();
    const only = new Y.Doc(); Y.applyUpdate(only, s.puts[1].body);
    expect(only.getText('t').toString()).toContain('a'); // full state, not a delta against d1
    expect(s.puts[1].draftId).toBe('d2');
  });

  it('a big state leaving the page is not sent with keepalive (the browser limit is 64KB)', () => {
    const s = setup({ beacon: false });
    s.saver.attach('d1', s.doc);
    s.type('x'.repeat(70_000)); s.saver.flush(true);
    expect(s.puts[0].keepalive).toBe(false);
  });

  it('leaving: uses the beacon, and does not also PUT when it was taken', () => {
    const s = setup();
    s.saver.attach('d1', s.doc); s.type('a');
    s.saver.flush(true);
    expect(s.beacons).toEqual(['d1']);
    expect(s.puts).toHaveLength(0);
  });

  it('leaving with no beacon: PUT with keepalive', () => {
    const s = setup({ beacon: false });
    s.saver.attach('d1', s.doc); s.type('a');
    s.saver.flush(true);
    expect(s.puts[0].keepalive).toBe(true);
  });

  it('detach saves what is left; nothing unsaved means nothing sent', () => {
    const s = setup();
    s.saver.attach('d1', s.doc); s.type('a');
    s.saver.detach();
    expect(s.puts).toHaveLength(1);
    s.saver.attach('d1', s.doc); s.saver.detach();
    expect(s.puts).toHaveLength(1);
  });
});
