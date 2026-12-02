// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import * as Y from 'yjs';
import { YjsSaver, type SaverDeps } from '@/lib/collab/yjs-saver';

function setup(opts: { putOk?: boolean; beacon?: boolean } = {}) {
  let t = 0;
  const timers: { fn: () => void; at: number; id: number }[] = [];
  let nextId = 1;
  const puts: { draftId: string; body: Uint8Array; keepalive: boolean }[] = [];
  const beacons: string[] = [];
  const deps: SaverDeps = {
    getY: () => Y,
    put: async (draftId, body, keepalive) => { puts.push({ draftId, body, keepalive }); return opts.putOk ?? true; },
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
    s.saver.attach('d1');
    s.type('a'); s.advance(1500); s.type('b'); s.advance(1500);
    expect(s.puts).toHaveLength(0);
    s.advance(600);
    await flushMicrotasks();
    expect(s.puts).toHaveLength(1);
    expect(s.puts[0].draftId).toBe('d1');
  });

  it('saves at once after 8s of continuous typing', () => {
    const s = setup();
    s.saver.attach('d1');
    for (let i = 0; i < 12; i++) { s.type('x'); s.advance(1000); } // never idle for 2s
    expect(s.puts.length).toBeGreaterThanOrEqual(1);
  });

  it('a change made before the draft has an id is saved when it gets one', async () => {
    const s = setup();
    s.type('early'); s.advance(5000);
    expect(s.puts).toHaveLength(0);
    s.saver.attach('d1'); s.advance(2100);
    await flushMicrotasks();
    expect(s.puts).toHaveLength(1);
  });

  it('sends only what the server does not have yet', async () => {
    const s = setup();
    s.saver.attach('d1');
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
    s.saver.attach('d1');
    s.type('!');
    s.advance(2100); await flushMicrotasks();
    const only = new Y.Doc(); Y.applyUpdate(only, s.puts[0].body);
    expect(only.getText('t').toString()).not.toContain('server text');
  });

  it('a failed save is tried again with the next change', async () => {
    const s = setup({ putOk: false });
    s.saver.attach('d1');
    s.type('a'); s.advance(2100); await flushMicrotasks();
    expect(s.saver.hasUnsaved).toBe(true);
  });

  it('leaving: uses the beacon, and does not also PUT when it was taken', () => {
    const s = setup();
    s.saver.attach('d1'); s.type('a');
    s.saver.flush(true);
    expect(s.beacons).toEqual(['d1']);
    expect(s.puts).toHaveLength(0);
  });

  it('leaving with no beacon: PUT with keepalive', () => {
    const s = setup({ beacon: false });
    s.saver.attach('d1'); s.type('a');
    s.saver.flush(true);
    expect(s.puts[0].keepalive).toBe(true);
  });

  it('detach saves what is left; nothing unsaved means nothing sent', () => {
    const s = setup();
    s.saver.attach('d1'); s.type('a');
    s.saver.detach();
    expect(s.puts).toHaveLength(1);
    s.saver.attach('d1'); s.saver.detach();
    expect(s.puts).toHaveLength(1);
  });
});
