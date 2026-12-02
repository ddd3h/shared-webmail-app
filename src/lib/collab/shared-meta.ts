import type * as Y from 'yjs';

/**
 * The small settings that every person on a shared draft sees the same (kept in the doc's `meta` map, so they are saved with it).
 *
 * Rules:
 *  - I1 What is shown is the shared value when there is one. A viewer's own signature never replaces it (see resolveSignature).
 *  - I2 The shared signature is written by a seed only while nothing is stored; after that only a person's choice writes it.
 */
export class SharedMeta {
  constructor(private readonly map: Y.Map<unknown>) {}

  get signature(): string | undefined {
    const v = this.map.get('signature');
    return typeof v === 'string' ? v : undefined;
  }

  get sigVisible(): boolean | undefined {
    const v = this.map.get('sigVisible');
    return typeof v === 'boolean' ? v : undefined;
  }

  /** Writes the signature only if none is stored. Returns whether it wrote. */
  seedSignature(candidate: string): boolean {
    if (this.map.get('signature') !== undefined) return false;
    this.map.set('signature', candidate);
    return true;
  }

  setSignature(sig: string): void {
    this.map.set('signature', sig);
  }

  setSigVisible(visible: boolean): void {
    this.map.set('sigVisible', visible);
  }

  /** Calls `cb` on every change (local or remote). Returns the function that stops it. */
  observe(cb: () => void): () => void {
    this.map.observe(cb);
    return () => this.map.unobserve(cb);
  }
}

export type SharedValues = { signature?: string; sigVisible?: boolean };

/**
 * The signature to show. `shared` is null when there is no shared doc.
 * Shared: the stored value, else the one the draft starts with (its creator's, else our own). Not shared: the one picked, else our own.
 */
export function resolveSignature(a: { shared: SharedValues | null; creator: string | null; own: string; picked?: string | null }): string {
  if (a.shared) return a.shared.signature ?? a.creator ?? a.own;
  return a.picked ?? a.own;
}

export function resolveSigVisible(a: { shared: SharedValues | null; local: boolean }): boolean {
  return a.shared ? (a.shared.sigVisible ?? true) : a.local;
}
