// A report of the caret jumping to the start of the mail body while somebody types (the "cursor goes to the first line" problem,
// seen with fast IME typing on Mac Chrome, never reproduced here). The editor sends one to /api/diag/editor-jump when it happens
// (see lib/editor-jump-watch.ts) and the server writes it to its log, so the cause can be read from the order of events.
//
// Nothing typed is ever recorded: only the names of a few keys (Space, Enter, arrows...), shortcut letters pressed with Cmd/Ctrl,
// event kinds, input types (insertCompositionText...), lengths, positions and times. The server checks this again (isSafeDetail).

/** kd keydown · cs/cu/ce composition start/update/end · bi beforeinput · md mousedown · ts touchstart · fo/bl focus/blur ·
 *  sc the page's selection moved (position in the doc) · tr a transaction (old and new caret) · cr/de editor made/destroyed · jump the jump itself ·
 *  mu the editor's DOM changed (kinds, tag and attribute names only; a = records, b = 1 when a node not made by the editor was added) ·
 *  sv the draft was saved or joined its room (see SAVE_EVENTS) */
export const JUMP_EVENT_KINDS = ['kd', 'cs', 'cu', 'ce', 'bi', 'md', 'ts', 'fo', 'bl', 'sc', 'tr', 'cr', 'de', 'jump', 'mu', 'sv'] as const;
export type JumpEventKind = (typeof JUMP_EVENT_KINDS)[number];
/** [ms from the jump, kind, detail, a, b, which editor on the page] */
export type JumpEvent = [number, JumpEventKind, string, number, number, number];

/** typing · nav · pointer · remote · undo · range: see docs/15 · foreign: the doc changed with no input and no meta (the editor read a DOM change it
 *  did not make) · deleted: the text the caret was in was removed by a change that was not typed here */
export const JUMP_TAGS = ['typing', 'nav', 'pointer', 'remote', 'undo', 'range', 'foreign', 'deleted'] as const;
export type JumpTag = (typeof JUMP_TAGS)[number];

/** Where the caret went: the start of the body, or the start of a line (a paragraph, or just after a line break). Soft-wrapped lines are not seen. */
export const JUMP_KINDS = ['doc', 'line'] as const;
export type JumpKind = (typeof JUMP_KINDS)[number];

/** ys/yo/ye shared save sent/ok/failed · ds/do/de draft (JSON) save sent/ok/failed · id the draft got its id · join the shared room was joined ·
 *  sync the room's first sync · idb this browser's copy was read */
export const SAVE_EVENTS = ['ys', 'yo', 'ye', 'ds', 'do', 'de', 'id', 'join', 'sync', 'idb'] as const;
export type SaveEvent = (typeof SAVE_EVENTS)[number];

export type JumpReport = {
  v: 2;
  shared: boolean;
  path: string;
  jump: { kind: JumpKind; from: number; to: number; start: number; size: number; docChanged: boolean; metas: string[]; composing: boolean; focused: boolean; tags: JumpTag[] };
  events: JumpEvent[];
};

// Keys whose name says nothing about the text: they are recorded by name. Every other key is "char".
const NAMED_KEYS = new Set([
  'Enter', 'Backspace', 'Delete', 'Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown',
  'Process', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Dead', 'Unidentified', 'Lang1', 'Lang2', 'KanaMode', 'Eisu', 'Convert',
  'NonConvert', 'Hiragana', 'Katakana', 'HiraganaKatakana', 'Zenkaku', 'Hankaku', 'ZenkakuHankaku', 'Alphanumeric',
]);
const NAV_KEYS = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown']);

type KeyLike = { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean };

/** "Space", "Enter", "M+z" (Cmd+Z), "S+char"... never the character typed (and never `code`: during IME it is the romaji). */
export function keyLabel(e: KeyLike): string {
  const mods = (e.metaKey ? 'M' : '') + (e.ctrlKey ? 'C' : '') + (e.altKey ? 'A' : '') + (e.shiftKey ? 'S' : '');
  let name: string;
  if (e.key === ' ') name = 'Space';
  else if (NAMED_KEYS.has(e.key)) name = e.key;
  else if ((e.metaKey || e.ctrlKey) && /^[a-zA-Z]$/.test(e.key)) name = e.key.toLowerCase(); // a shortcut (Cmd+Z, Ctrl+A), not text
  else name = 'char';
  return mods ? `${mods}+${name}` : name;
}

const LABEL = /^(?:([MCAS]{1,4})\+)?([A-Za-z0-9]{1,20})$/;
/** A key that moves the caret on purpose: an arrow, Home/End, Page Up/Down, or a Cmd/Ctrl shortcut (Ctrl+A goes to the line start on a Mac). */
export function isNavLabel(label: string): boolean {
  const m = LABEL.exec(label);
  if (!m) return false;
  const [, mods = '', name] = m;
  return NAV_KEYS.has(name) || (/[MC]/.test(mods) && /^[a-z]$/.test(name));
}

/** The details a report may carry, checked on the server so that a bug in the page cannot send typed text. */
export function isSafeDetail(kind: JumpEventKind, detail: string): boolean {
  switch (kind) {
    case 'kd': {
      const m = LABEL.exec(detail);
      if (!m) return false;
      const [, mods = '', name] = m;
      return name === 'Space' || name === 'char' || NAMED_KEYS.has(name) || (/^[a-z]$/.test(name) && /[MC]/.test(mods));
    }
    case 'bi': return /^[a-zA-Z]{0,40}$/.test(detail); // an inputType: insertText, insertCompositionText, deleteContentBackward...
    case 'tr': return /^[DS]{0,2}\|[A-Za-z0-9$_,-]{0,300}$/.test(detail); // D doc changed, S selection set | the names of the metas
    case 'mu': return /^[A-Za-z0-9#@+.:,_-]{0,200}$/.test(detail); // c text changed, +TAG.class added, -TAG removed, @attr changed
    case 'sv': return (SAVE_EVENTS as readonly string[]).includes(detail);
    default: return detail === '';
  }
}

/** A meta name of a transaction (a plugin key such as "y-sync$", or "pointer", "composition"): code, never text. */
export const isMetaName = (s: string) => /^[A-Za-z0-9$_-]{1,40}$/.test(s);

/**
 * Did the caret jump (back) to the start of the doc? Measured from where the selection began before and after (`from`): during an IME
 * conversion the clause being converted may be a selected range, and typing over a range that began at the start is not a jump.
 * `start` is the first place a caret can be (1 for a doc that starts with a paragraph). Two shapes count: right at the start, having been
 * at least 3 places further on; or a few characters past the start, having been far further on (the jump, and what was typed there before
 * the next transaction). Converting a long phrase with the IME moves the caret back only a few places.
 */
export function isJumpToStart(p: { oldFrom: number; newFrom: number; start: number }): boolean {
  const back = p.oldFrom - p.newFrom;
  if (p.newFrom <= p.start + 1 && back >= 3) return true;
  return p.newFrom <= p.start + 12 && back >= 15;
}

/** What one transaction did to the caret, as the recorder sees it (all positions in the doc of the moment named). */
export type CaretMove = {
  /** Where the selection began before the transaction. */
  oldFrom: number;
  /** oldFrom carried through the transaction's changes (assoc -1: text inserted right at the caret stays after it). */
  mapped: number;
  /** The text right around oldFrom was removed by the transaction (both sides: the caret was inside what was replaced). */
  deletedAcross: boolean;
  /** Where the caret is after it: its start, or the moving end of a range that ends far on. */
  newPos: number;
  /** The first place a caret can be in the doc. */
  start: number;
  /** newPos is the start of a paragraph or just after a line break. */
  atLineStart: boolean;
  docChanged: boolean;
  /** A change that came from another person (or this person's other window) through the shared doc. */
  remote: boolean;
  /** The doc change carried no meta at all. */
  noMeta: boolean;
  /** A key, beforeinput or composition here within the last second. */
  recentInput: boolean;
  /** A click/tap or a caret key (arrows, Home/End, Cmd/Ctrl shortcuts) within the last 0.8 s. */
  intent: boolean;
  focused: boolean;
};

export type JumpVerdict = { kind: JumpKind; extraTags: JumpTag[] } | null;

/**
 * Is this transaction a caret jump worth a report? Pure, so the rules can be checked on their own (tests/unit/editor-jump.test.ts).
 *
 * J1 Moved on purpose: a move with no doc change right after a click/tap or a caret key is the person's own, never a jump.
 * J2 Own typing never counts: the distance is measured from oldFrom carried through the change (`mapped`), so inserting, Enter, Backspace,
 *    deleting to the line start, IME conversion and typing over a selection all leave the caret at (or after) where the old one maps to.
 * J3 Swept away: when the change was not typed here (remote, or no input in the last second, or the editor not focused) and it removed the
 *    text around the caret, mapping says nothing (it puts the caret at the edge of what was removed); then the distance is from where the
 *    caret was, and the report carries `deleted`.
 * J4 The caret must have gone back at least 3 places, to the start of the body (`doc`, the shapes of isJumpToStart) or of a line (`line`).
 * J5 `foreign`: the doc changed, with no meta and no input in the last second: the editor read a DOM change it did not make (an extension?).
 */
export function classifyJump(m: CaretMove): JumpVerdict {
  if (!m.docChanged && m.intent) return null; // J1
  const external = m.docChanged && (m.remote || !m.recentInput || !m.focused);
  const swept = external && m.deletedAcross; // J3
  const from = swept ? m.oldFrom : m.mapped; // J2
  const extraTags: JumpTag[] = [];
  if (swept) extraTags.push('deleted');
  if (m.docChanged && m.noMeta && !m.recentInput) extraTags.push('foreign'); // J5
  if (isJumpToStart({ oldFrom: from, newFrom: m.newPos, start: m.start })) return { kind: 'doc', extraTags };
  if (m.atLineStart && m.newPos > m.start + 1 && from - m.newPos >= 3) return { kind: 'line', extraTags }; // J4
  return null;
}

/** The page the editor was on, with record ids taken out: "/threads/:id". */
export function pathPattern(path: string): string {
  return path.split('?')[0].split('/').map(seg => {
    if (seg === '') return seg;
    if (/^\d+$/.test(seg)) return ':n';
    if (/^[a-z][a-z-]{0,24}$/.test(seg)) return seg; // a word of the app (threads, compose, year-end); an id has digits
    return ':id';
  }).join('/').slice(0, 120);
}
