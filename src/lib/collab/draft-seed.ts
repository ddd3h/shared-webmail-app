/**
 * What a new shared doc starts with, first one that exists:
 *  1. the text carried over from the plain editor (From was changed to a shared mailbox),
 *  2. an old draft's HTML body (saved before drafts were shared docs),
 *  3. the body a new message starts with (a forwarded message), only while there is no draft (no room) yet.
 * Not a shared editor: nothing.
 */
export function pickCollabSeed(a: { shared: boolean; carry: string | null; legacy: string | null; initialBody: string; hasDraftId: boolean }): string | null {
  if (!a.shared) return null;
  return a.carry ?? a.legacy ?? (!a.hasDraftId && a.initialBody ? a.initialBody : null);
}
