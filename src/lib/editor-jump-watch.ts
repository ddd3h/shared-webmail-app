// Watches the mail editor for the caret jumping back to the start of the body or of a line, and reports it with what came just before and
// after (see lib/editor-jump.ts for what a report holds, why no typed text is in it, and classifyJump for what counts as a jump).
//
// It only looks: the plugin never changes a transaction or the selection, and handles no event (every handler returns false).
// Per keystroke it pushes a few small entries into the page's ring buffer (lib/editor-jump-ring.ts); nothing is serialized until a jump is seen.
// At most one report per 30 seconds and five per page load (moves made on purpose are dropped before they count), and a failed send is ignored.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, Selection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import { classifyJump, isMetaName, isNavLabel, keyLabel, pathPattern, type JumpEvent, type JumpEventKind, type JumpKind, type JumpReport, type JumpTag } from '@/lib/editor-jump';
import { clearRing, lastSeq, now, push, ring, type Entry } from '@/lib/editor-jump-ring';

export const JUMP_REPORT_URL = '/api/diag/editor-jump';
const BEFORE_MS = 6000;    // what came before the jump that goes into the report
const AFTER_MS = 1500;     // the report waits this long, to show what came after (did the caret come back?)
const MAX_EVENTS = 300;
const GAP_MS = 30_000;
const PAGE_MAX = 5;
const INPUT_MS = 1000;     // a key, beforeinput or composition this recent: the change was typed here
const INTENT_MS = 800;     // a click/tap or caret key this recent: a move with no doc change was made on purpose

let sentOnPage = 0;
let lastSentAt = -Infinity;
let serial = 0;

/** For tests: forget everything (the buffer and the per-page limits). */
export function resetJumpWatch() {
  clearRing();
  sentOnPage = 0;
  lastSentAt = -Infinity;
}

export function postJumpReport(report: JumpReport) {
  try {
    void fetch(JUMP_REPORT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report), keepalive: true }).catch(() => {});
  } catch { /* never let a report get in the way of typing */ }
}

const recent = (ms: number, kinds: JumpEventKind[], at = now()) => ring.filter(x => at - x.t <= ms && kinds.includes(x.k));
const hadInput = () => recent(INPUT_MS, ['kd', 'bi', 'cs', 'cu', 'ce']).length > 0;
const hadIntent = () => recent(INTENT_MS, ['md', 'ts']).length > 0 || recent(INTENT_MS, ['kd']).some(x => isNavLabel(x.d));

// A DOM change, as names only: "c" text changed, "+P" / "+SPAN.cls" / "+#t" added (no "+" record for the editor's own nodes is marked
// foreign), "-P" removed, "@style" attribute. Never text or attribute values.
const CLASS = /^[A-Za-z0-9_-]{1,30}$/;
function mutationSummary(records: MutationRecord[]): { detail: string; foreign: boolean } {
  const tokens = new Set<string>();
  let foreign = false;
  const name = (n: Node) => (n.nodeType === 3 ? '#t' : n.nodeName.slice(0, 20).replace(/[^A-Za-z0-9-]/g, ''));
  for (const r of records) {
    if (r.type === 'characterData') tokens.add('c');
    else if (r.type === 'attributes' && r.attributeName) tokens.add(`@${r.attributeName.slice(0, 30).replace(/[^A-Za-z0-9_-]/g, '')}`);
    else if (r.type === 'childList') {
      r.addedNodes.forEach(n => {
        const own = !!(n as unknown as { pmViewDesc?: unknown }).pmViewDesc;
        if (!own && n.nodeType === 1) foreign = true;
        const cls = n.nodeType === 1 ? (n as Element).classList?.[0] : undefined;
        tokens.add(`+${name(n)}${cls && CLASS.test(cls) ? `.${cls}` : ''}${own ? '' : ':x'}`);
      });
      r.removedNodes.forEach(n => tokens.add(`-${name(n)}`));
    }
    if (tokens.size >= 8) break;
  }
  return { detail: [...tokens].slice(0, 8).join(',').slice(0, 200), foreign };
}

function metaNames(tr: Transaction): string[] {
  const meta = (tr as unknown as { meta?: Record<string, unknown> }).meta ?? {};
  const names = Object.keys(meta).filter(isMetaName);
  if ((tr.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin) names.push('remote');
  return names.slice(0, 12);
}

function tagsFor(before: Entry[], jumpAt: number, metas: string[]): JumpTag[] {
  const within = (ms: number, kinds: JumpEventKind[]) => before.filter(x => jumpAt - x.t <= ms && kinds.includes(x.k));
  const tags: JumpTag[] = [];
  if (within(2000, ['kd', 'cs', 'cu', 'ce', 'bi']).length) tags.push('typing');
  if (within(800, ['kd']).some(x => isNavLabel(x.d))) tags.push('nav');
  if (within(800, ['md', 'ts']).length) tags.push('pointer');
  if (metas.includes('remote')) tags.push('remote');
  if (metas.includes('y-undo$') || within(800, ['kd']).some(x => /^[MC]+S?\+z$/.test(x.d)) || within(800, ['bi']).some(x => x.d.startsWith('history'))) tags.push('undo');
  return tags;
}

class Watcher {
  readonly id = ++serial;
  view: EditorView | null = null;
  /** A mouse button or finger is down (from mousedown/touchstart in the editor until it is let go anywhere on the page). */
  pointerDown = false;
  private collecting: ReturnType<typeof setTimeout> | null = null;
  private flush: (() => void) | null = null;

  constructor(private shared: boolean, private send: (r: JumpReport) => void) {}

  onTransaction(tr: Transaction, before: EditorState, after: EditorState) {
    const oldHead = before.selection.head;
    const newHead = after.selection.head;
    if (!tr.docChanged && oldHead === newHead) return; // the many no-op transactions (carets of the others) are left out
    const metas = metaNames(tr);
    push('tr', this.id, `${tr.docChanged ? 'D' : ''}${tr.selectionSet ? 'S' : ''}|${metas.join(',')}`, oldHead, newHead);
    const start = Selection.atStart(after.doc).from;
    const oldFrom = before.selection.from;
    // a range that ends far on (Shift+click, a selection dragged up) is a selection, not a jump: then where it ends counts
    const newPos = after.selection.empty ? after.selection.from : after.selection.head;
    const mapped = tr.mapping.mapResult(oldFrom, -1);
    const $new = after.doc.resolve(newPos);
    const atLineStart = $new.parent.isTextblock && ($new.parentOffset === 0 || $new.nodeBefore?.type.name === 'hardBreak');
    const verdict = classifyJump({
      oldFrom, mapped: mapped.pos, deletedAcross: tr.docChanged && mapped.deletedAcross, newPos, start, atLineStart,
      docChanged: tr.docChanged, remote: metas.includes('remote'), noMeta: metas.length === 0,
      // on purpose: a click/tap or caret key just now, a finger or button still down (a drag lasts longer than 0.8 s),
      // or a selection the editor made from the pointer (its "pointer" meta)
      recentInput: hadInput(), intent: hadIntent() || this.pointerDown || metas.includes('pointer'), focused: !!this.view?.hasFocus(),
    });
    if (verdict) this.onJump({ kind: verdict.kind, extraTags: verdict.extraTags, oldFrom, newFrom: newPos, start, size: after.doc.content.size, docChanged: tr.docChanged, metas, range: !before.selection.empty });
  }

  private onJump(j: { kind: JumpKind; extraTags: JumpTag[]; oldFrom: number; newFrom: number; start: number; size: number; docChanged: boolean; metas: string[]; range: boolean }) {
    const at = now();
    if (this.collecting || sentOnPage >= PAGE_MAX || at - lastSentAt < GAP_MS) return;
    sentOnPage++;
    lastSentAt = at;
    const mark = lastSeq(); // everything up to the jump's own transaction
    const before = ring.filter(x => at - x.t <= BEFORE_MS);
    const jump: JumpReport['jump'] = {
      kind: j.kind, from: j.oldFrom, to: j.newFrom, start: j.start, size: j.size, docChanged: j.docChanged, metas: j.metas,
      composing: !!this.view?.composing, focused: !!this.view?.hasFocus(), tags: [...tagsFor(before, at, j.metas), ...(j.range ? ['range' as const] : []), ...j.extraTags],
    };
    this.flush = () => {
      this.collecting = null;
      this.flush = null;
      const after = ring.filter(x => x.n > mark && x.t - at <= AFTER_MS + 500);
      const row = (x: Entry): JumpEvent => [Math.round(x.t - at), x.k, x.d, x.a, x.b, x.e];
      const kept = after.slice(0, MAX_EVENTS / 2);
      const events: JumpEvent[] = [...before.slice(-(MAX_EVENTS - kept.length - 1)).map(row), [0, 'jump', '', j.oldFrom, j.newFrom, this.id], ...kept.map(row)];
      const path = typeof location !== 'undefined' ? pathPattern(location.pathname) : '';
      try { this.send({ v: 2, shared: this.shared, path, jump, events }); } catch { /* ignore */ }
    };
    this.collecting = setTimeout(() => this.flush?.(), AFTER_MS);
  }

  attach(view: EditorView) {
    this.view = view;
    push('cr', this.id);
    const onSelection = () => {
      const sel = view.dom.ownerDocument.getSelection();
      if (!sel?.focusNode || !view.dom.contains(sel.focusNode)) return;
      let pos = -1;
      try { pos = view.posAtDOM(sel.focusNode, sel.focusOffset); } catch { /* the DOM is mid-change */ }
      push('sc', this.id, '', pos, view.composing ? 1 : 0);
    };
    view.dom.ownerDocument.addEventListener('selectionchange', onSelection);
    // what changes the editor's DOM, in the order it happens: the editor's own writes come right after a transaction ("tr"),
    // a change made by something else comes first and is then read back as a transaction with no meta
    const MO = view.dom.ownerDocument.defaultView?.MutationObserver;
    const observer = MO ? new MO(records => {
      try {
        const m = mutationSummary(records);
        // the same change again and again (each keystroke's text change) is one entry, so it cannot push the save marks out of the ring
        // (each keystroke puts its transaction between two such changes: the same change among the last few entries is moved to the end)
        let count = records.length, foreign = m.foreign ? 1 : 0;
        for (let i = ring.length - 1; i >= Math.max(0, ring.length - 8); i--) {
          const x = ring[i];
          if (x.k === 'mu' && x.e === this.id && x.d === m.detail) { count += x.a; foreign |= x.b; ring.splice(i, 1); break; }
        }
        push('mu', this.id, m.detail, count, foreign);
      } catch { /* ignore */ }
    }) : null;
    observer?.observe(view.dom, { childList: true, subtree: true, characterData: true, attributes: true });
    const doc = view.dom.ownerDocument;
    const down = () => { this.pointerDown = true; };
    const up = () => { this.pointerDown = false; };
    view.dom.addEventListener('mousedown', down, true);
    view.dom.addEventListener('touchstart', down, true);
    for (const t of ['mouseup', 'touchend', 'touchcancel', 'dragend']) doc.addEventListener(t, up, true);
    return {
      destroy: () => {
        observer?.disconnect();
        view.dom.removeEventListener('mousedown', down, true);
        view.dom.removeEventListener('touchstart', down, true);
        for (const t of ['mouseup', 'touchend', 'touchcancel', 'dragend']) doc.removeEventListener(t, up, true);
        view.dom.ownerDocument.removeEventListener('selectionchange', onSelection);
        push('de', this.id);
        if (this.collecting) { clearTimeout(this.collecting); this.flush?.(); }
        this.view = null;
      },
    };
  }

  plugin() {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const w = this;
    const note = (k: JumpEventKind, d = '', a = 0, b = 0) => { push(k, w.id, d, a, b); return false; };
    return new Plugin({
      key: new PluginKey(`jumpWatch${this.id}`),
      // Plugin state is the one place that sees every transaction with the state before and after it. Nothing is stored in it.
      state: {
        init: () => null,
        apply(tr, value, before, after) { try { w.onTransaction(tr, before, after); } catch { /* never in the way */ } return value; },
      },
      view: view => w.attach(view),
      props: {
        handleDOMEvents: {
          keydown: (_v, e) => note('kd', keyLabel(e), e.isComposing ? 1 : 0, e.keyCode === 229 ? 1 : 0),
          compositionstart: (_v, e) => note('cs', '', e.data?.length ?? 0),
          compositionupdate: (_v, e) => note('cu', '', e.data?.length ?? 0),
          compositionend: (_v, e) => note('ce', '', e.data?.length ?? 0),
          beforeinput: (_v, e) => note('bi', /^[a-zA-Z]{0,40}$/.test(e.inputType) ? e.inputType : '', e.data?.length ?? 0, e.isComposing ? 1 : 0),
          mousedown: () => note('md'),
          touchstart: () => note('ts'),
          focus: () => note('fo'),
          blur: () => note('bl'),
        },
      },
    });
  }
}

/** Add to the editor's extensions. `shared`: the shared-draft editor (Yjs). `send` is for tests. */
export const JumpWatch = Extension.create<{ shared: boolean; send?: (r: JumpReport) => void }>({
  name: 'jumpWatch',
  addOptions() { return { shared: false, send: undefined }; },
  addProseMirrorPlugins() {
    return [new Watcher(this.options.shared, this.options.send ?? postJumpReport).plugin()];
  },
});
