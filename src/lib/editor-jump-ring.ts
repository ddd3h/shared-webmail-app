// The page's timeline for the caret-jump recorder (lib/editor-jump-watch.ts): the editor pushes its events here, and the draft
// savers push when they save (noteDraftEvent), so a report shows whether a jump came while a save was going on.
// No editor library is imported here, so the savers can use it without pulling the editor into their bundle.
import type { JumpEventKind, SaveEvent } from '@/lib/editor-jump';

export type Entry = { n: number; t: number; k: JumpEventKind; d: string; a: number; b: number; e: number };

export const RING = 200; // entries kept (a fast typist makes about 7 per keystroke)

// One buffer for the page: when the editor is rebuilt, the old one's last moments and the new one's first stay in one timeline.
export const ring: Entry[] = [];
let seq = 0; // the order of entries (two can share a millisecond)
export const now = () => Date.now();

export function push(k: JumpEventKind, editor: number, d = '', a = 0, b = 0) {
  ring.push({ n: ++seq, t: now(), k, d, a, b, e: editor });
  if (ring.length > RING) ring.splice(0, ring.length - RING);
}

/** The newest entry number (everything up to a jump is "before" it). */
export const lastSeq = () => seq;

/** A save of the draft started or ended, the draft got its id, or the shared room was joined (see SaveEvent). Never throws. */
export function noteDraftEvent(ev: SaveEvent) {
  try { push('sv', 0, ev); } catch { /* never in the way */ }
}

/** For tests: forget the timeline. */
export function clearRing() {
  ring.length = 0;
}
