// How an AI agent that operates a person's own browser is recognised (docs/24_security.md, "AIによるブラウザの操作"). Such an agent sends
// nothing that tells it from the person: the User-Agent, the cookie and the address are the person's. It shows in the page:
//
// - certain signs: `navigator.webdriver`, and the elements that known agents add to the page while they work (gone when they stop);
// - the pointer: an agent's pointer is put on the button in one step, a person's travels there. In recorded sessions (Claude in Chrome,
//   ChatGPT, Playwright) every click had one pointer event before it; a person's clicks had ten to a hundred.
//
// What is looked at stays in the page. The server is told only WHICH sign was found. No server-only imports: used on both sides.

export const AGENT_SIGNS = ['claude_in_chrome', 'chatgpt', 'webdriver', 'pointer'] as const;
export type AgentSign = (typeof AGENT_SIGNS)[number];

export const AGENT_SIGN_LABEL: Record<AgentSign, string> = {
  claude_in_chrome: 'Claude in Chrome', chatgpt: 'ChatGPT', webdriver: '自動操作のブラウザ', pointer: 'ポインタの動き（機械的なクリック）',
};

const MARKERS: { id: string; sign: AgentSign }[] = [
  { id: 'claude-agent-glow-border', sign: 'claude_in_chrome' },
  { id: 'claude-phantom-cursor', sign: 'claude_in_chrome' },
  { id: 'codex-agent-overlay-root', sign: 'chatgpt' },
];

/** The certain signs of an agent at work in this page right now (null = none). An agent's own elements hang directly on <html> or <body>; the same id
 *  further down is content of the page (a mail that somebody sent, for one) and says nothing: otherwise a mail could lock its reader out. */
export function certainSign(doc: Document = document, nav: Pick<Navigator, 'webdriver'> = navigator): AgentSign | null {
  if (nav.webdriver) return 'webdriver';
  const tops = [...Array.from(doc.documentElement.children), ...Array.from(doc.body?.children ?? [])];
  return MARKERS.find(m => tops.some(el => el.id === m.id))?.sign ?? null;
}

export type Point = { x: number; y: number };
const TRAVEL_PX = 60;     // shorter ways are not judged: a small move may well be a single step for a person too
const JUMP_STEPS = 2;     // a way with at most this many pointer positions on it was not travelled, but jumped
const LAST_CLICKS = 5;    // of the last five clicks that were judged ...
const JUMPS_NEEDED = 3;   // ... three have to be jumps
const FORGET_MS = 10 * 60_000;

/**
 * Watches the way of the mouse to each click. Told of every position (`move`) and every press (`press`, which answers whether the pointer now looks
 * like an agent's). Only the mouse is ever judged: not touch, not a pen, not the keyboard, not how text comes in (dictation, password managers).
 * `lost` is for whenever the pointer may have moved without the page seeing it (left the window, went over a frame, a touch in between): the next
 * way has no known beginning and is not judged.
 */
export class PointerWatch {
  private from: Point | null = null; // where the way to the next click begins
  private at: Point | null = null;   // the last position
  private steps = 0;
  private judged: { t: number; jump: boolean }[] = [];

  /** `positions`: how many positions the event stands for (a busy page gets several moves at once, see getCoalescedEvents) */
  move(p: Point, positions = 1) {
    if (this.at && this.at.x === p.x && this.at.y === p.y) return; // (browsers repeat the position when the page changes under a resting pointer)
    this.at = p;
    this.from ??= p;
    this.steps += Math.max(1, positions);
  }

  press(p: Point, t: number): boolean {
    const from = this.from;
    if (from && Math.hypot(p.x - from.x, p.y - from.y) >= TRAVEL_PX) {
      this.judged = [...this.judged.filter(j => t - j.t < FORGET_MS), { t, jump: this.steps <= JUMP_STEPS }].slice(-LAST_CLICKS);
    }
    this.from = p; this.at = p; this.steps = 0;
    return this.judged.filter(j => j.jump).length >= JUMPS_NEEDED;
  }

  lost() { this.from = null; this.at = null; this.steps = 0; }
  forget() { this.lost(); this.judged = []; }
}
