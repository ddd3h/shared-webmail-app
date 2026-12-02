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
  /** The doc the screen has now (changes are marked on it). */
  private doc: YNS.Doc | null = null;
  /** The doc and draft that saving is switched on for (set by attach). A save always goes to this pair, so edits never go to another draft. */
  private target: { doc: YNS.Doc; draftId: string } | null = null;
  private unsaved = new WeakSet<YNS.Doc>();
  private saved: { draftId: string | null; sv: Uint8Array } | null = null;
  private timer: unknown = null;
  private firstUnsavedAt: number | null = null;

  constructor(private readonly deps: SaverDeps) {}

  /** Whether the current doc has changes the server does not have. */
  get hasUnsaved(): boolean { return !!this.doc && this.unsaved.has(this.doc); }

  /** A new doc: what the server had for the old one means nothing here. Changes of the old doc stay owed to it (see detach). */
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
    if (!this.doc) return;
    this.unsaved.add(this.doc);
    this.schedule();
  }

  /** The doc has a draft id: save what was typed before, and from now on save changes. */
  attach(draftId: string, doc: YNS.Doc): void {
    this.target = { doc, draftId };
    if (this.unsaved.has(doc)) this.schedule();
  }

  /** The doc or draft this was attached to goes away: save what is left of it, to the draft it belongs to. */
  detach(): void {
    this.flush(false);
    this.target = null;
  }

  /** `leaving`: the page is going away, so use a way of sending that survives it. */
  flush(leaving: boolean): void {
    this.cancelTimer();
    this.firstUnsavedAt = null;
    const target = this.target;
    const Y = this.deps.getY();
    if (!target || !Y || !this.unsaved.has(target.doc)) return;
    const { doc, draftId } = target;
    this.unsaved.delete(doc);
    const sv = Y.encodeStateVector(doc);
    const base = this.saved?.draftId === draftId ? this.saved.sv : null;
    const state = base ? Y.encodeStateAsUpdate(doc, base) : Y.encodeStateAsUpdate(doc);
    const done = () => { if (this.doc === doc) this.saved = { draftId, sv }; };
    if (leaving && this.deps.beacon(draftId, state)) { done(); return; }
    const failed = () => { this.unsaved.add(doc); };
    this.deps.put(draftId, state, leaving && state.byteLength < KEEPALIVE_MAX_BYTES)
      .then(ok => { if (ok) done(); else failed(); })
      .catch(failed);
  }

  private schedule(): void {
    if (!this.target) return; // nothing to save to yet; attach() picks it up
    const now = this.deps.now();
    if (this.firstUnsavedAt === null) this.firstUnsavedAt = now;
    this.cancelTimer();
    this.timer = this.deps.setTimer(() => this.flush(false), now - this.firstUnsavedAt > SAVE_AFTER_BUSY_MS ? 0 : SAVE_AFTER_IDLE_MS);
  }

  private cancelTimer(): void {
    if (this.timer !== null) this.deps.clearTimer(this.timer);
    this.timer = null;
  }
}
