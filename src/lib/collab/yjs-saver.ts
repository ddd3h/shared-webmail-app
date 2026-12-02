import type * as YNS from 'yjs';

type Y = typeof YNS;

export type SaverDeps = {
  /** The Yjs library, or null until it has loaded. */
  getY(): Y | null;
  /** PUTs the state. Resolves true when the server took it. */
  put(draftId: string, body: Uint8Array, keepalive: boolean): Promise<boolean>;
  /** Hands the state to the browser to send after the page is gone. Returns false when it cannot. */
  beacon(draftId: string, body: Uint8Array): boolean;
  now(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(t: unknown): void;
};

export const SAVE_AFTER_IDLE_MS = 2_000;
export const SAVE_AFTER_BUSY_MS = 8_000; // typing for longer than this: the next change saves at once
const KEEPALIVE_MAX_BYTES = 60_000;

/**
 * Saves a shared doc to the server a moment after it changes here.
 *
 * - Only what the server does not have yet is sent (`saved` is how far the server is known to reach).
 * - The server merges, so a save never drops what someone else wrote and saving twice is harmless.
 * - A change made before the draft has an id waits (`unsaved`) and is saved as soon as `attach` gives it one.
 */
export class YjsSaver {
  private doc: YNS.Doc | null = null;
  private draftId: string | null = null;
  private unsaved = false;
  private saved: { draftId: string | null; sv: Uint8Array } | null = null;
  private timer: unknown = null;
  private firstUnsavedAt = 0;

  constructor(private readonly deps: SaverDeps) {}

  get hasUnsaved(): boolean { return this.unsaved; }

  /** A new doc: what the server had for the old one means nothing here. */
  setDoc(doc: YNS.Doc | null): void {
    this.doc = doc;
    this.saved = null;
  }

  /** The server has at least this update (the saved state that was applied). Later saves send only what came after it. */
  noteServerHas(draftId: string | null, update: Uint8Array): void {
    const Y = this.deps.getY();
    if (Y && !this.saved) this.saved = { draftId, sv: Y.encodeStateVectorFromUpdate(update) };
  }

  /** A change made here (not one that arrived from elsewhere: its author saves it). */
  markUnsaved(): void {
    this.unsaved = true;
    this.schedule();
  }

  /** The draft has an id: save what was typed before, and from now on save changes. */
  attach(draftId: string): void {
    this.draftId = draftId;
    if (this.unsaved) this.schedule();
  }

  /** The draft or the screen goes away: save what is left. */
  detach(): void {
    this.flush(false);
    this.draftId = null;
  }

  /** `leaving`: the page is going away, so use a way of sending that survives it. */
  flush(leaving: boolean): void {
    this.cancelTimer();
    this.firstUnsavedAt = 0;
    const doc = this.doc;
    const draftId = this.draftId;
    const Y = this.deps.getY();
    if (!doc || !draftId || !this.unsaved || !Y) return;
    this.unsaved = false;
    const sv = Y.encodeStateVector(doc);
    const base = this.saved?.draftId === draftId ? this.saved.sv : null;
    const state = base ? Y.encodeStateAsUpdate(doc, base) : Y.encodeStateAsUpdate(doc);
    const done = () => { if (this.doc === doc) this.saved = { draftId, sv }; };
    if (leaving && this.deps.beacon(draftId, state)) { done(); return; }
    this.deps.put(draftId, state, leaving && state.byteLength < KEEPALIVE_MAX_BYTES)
      .then(ok => { if (ok) done(); else this.unsaved = true; })
      .catch(() => { this.unsaved = true; });
  }

  private schedule(): void {
    if (!this.doc || !this.draftId) return; // nothing to save to yet; attach() picks it up
    const now = this.deps.now();
    if (!this.firstUnsavedAt) this.firstUnsavedAt = now;
    this.cancelTimer();
    this.timer = this.deps.setTimer(() => this.flush(false), now - this.firstUnsavedAt > SAVE_AFTER_BUSY_MS ? 0 : SAVE_AFTER_IDLE_MS);
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.deps.clearTimer(this.timer);
    this.timer = null;
  }
}
