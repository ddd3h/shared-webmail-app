import { describe, it, expect, beforeEach } from 'vitest';
import { PointerWatch, certainSign } from '@/lib/agent-signals';
import { POINTER_GRACE_MS, agentsAreStopped, holdsAgain } from '@/lib/agent-hold';

const person = { webdriver: false };
type P = [x: number, y: number];

/** One way to a click: `steps` pointer positions from where the pointer is to `to`. */
function click(w: PointerWatch, from: P, to: P, steps: number, t: number) {
  for (let i = 1; i <= steps; i++) w.move({ x: from[0] + ((to[0] - from[0]) * i) / steps, y: from[1] + ((to[1] - from[1]) * i) / steps });
  return w.press({ x: to[0], y: to[1] }, t);
}
/** Clicks one after another; answers what `press` said each time. */
function clicks(places: P[], steps: number, w = new PointerWatch(), every = 1000) {
  return places.map((p, i) => click(w, places[i - 1] ?? [p[0] - 1, p[1]], p, steps, i * every));
}

describe('certainSign: 画面に出る、AIが動いている印', () => {
  beforeEach(() => { document.body.innerHTML = ''; document.getElementById('codex-agent-overlay-root')?.remove(); });
  const add = (id: string, to: Element = document.body) => { const el = document.createElement('div'); el.id = id; to.appendChild(el); return el; };

  it('何もなければ null。自動操作の印（webdriver）があれば webdriver', () => {
    expect(certainSign(document, person)).toBeNull();
    expect(certainSign(document, { webdriver: true })).toBe('webdriver');
  });
  it('AIが足す部品で見分け、AIが止まって部品が消えると null に戻る', () => {
    const glow = add('claude-agent-glow-border');
    expect(certainSign(document, person)).toBe('claude_in_chrome');
    glow.remove();
    expect(certainSign(document, person)).toBeNull();
    add('codex-agent-overlay-root', document.documentElement);
    expect(certainSign(document, person)).toBe('chatgpt');
  });
  it('ページの中身（届いたメールの本文など）に同じ id があっても、数えない', () => {
    const mail = add('mail');
    add('claude-agent-glow-border', mail);
    add('codex-agent-overlay-root', mail);
    expect(certainSign(document, person)).toBeNull();
  });
  it('AIの拡張機能を入れているだけ（<head> のスタイル）では、数えない', () => {
    const style = add('claude-agent-animation-styles', document.head);
    expect(certainSign(document, person)).toBeNull();
    style.remove();
  });
});

describe('PointerWatch: ポインタの動き', () => {
  // the places Claude in Chrome clicked in a recorded session: one pointer event before each click
  const RECORDED: P[] = [[733, 168], [733, 243], [733, 389], [364, 473], [395, 785], [393, 508]];

  it('記録したAIの操作（クリックごとに動きが1回）は、3回目の飛んだクリックで見つかる', () => {
    expect(clicks(RECORDED, 1)).toEqual([false, false, false, true, true, true]);
  });
  it('動きがまったくないまま、離れた場所が押されても見つかる', () => {
    const w = new PointerWatch();
    expect(RECORDED.slice(1).map((p, i) => w.press({ x: p[0], y: p[1] }, i * 1000))).toEqual([false, false, false, true, true]);
  });
  it('人の動き（途中を通る）は、何回クリックしても見つけない', () => {
    expect(clicks([...RECORDED, ...RECORDED, ...RECORDED], 10).some(Boolean)).toBe(false);
  });
  it('忙しいページで、動きが1回にまとめて届いても、人は人のまま', () => {
    const w = new PointerWatch();
    expect(RECORDED.map((p, i) => { w.move({ x: p[0], y: p[1] }, 12); return w.press({ x: p[0], y: p[1] }, i * 1000); }).some(Boolean)).toBe(false);
  });
  it('近い場所への短い動きと、同じ場所の連打は判定しない', () => {
    expect(clicks([[100, 100], [130, 100], [130, 100], [130, 100], [150, 130], [160, 150], [170, 160]], 1).some(Boolean)).toBe(false);
  });
  it('ポインタを見失ったあと（ウィンドウの外・メール本文の枠・タッチ）の1回目は判定しない', () => {
    const w = new PointerWatch();
    expect(RECORDED.map((p, i) => { w.lost(); w.move({ x: p[0], y: p[1] }); return w.press({ x: p[0], y: p[1] }, i * 1000); }).some(Boolean)).toBe(false);
  });
  it('飛んだクリックが、直近5回のうち2回までなら見つけない。10分より前のものは忘れる', () => {
    const w = new PointerWatch();
    const at: P[] = [[100, 100], [500, 100], [100, 100], [500, 100], [100, 100], [500, 100]];
    const steps = [1, 1, 10, 10, 1, 10];
    expect(at.map((p, i) => click(w, at[i - 1] ?? [99, 100], p, steps[i], i * 1000)).some(Boolean)).toBe(false);
    expect(clicks(RECORDED, 1, new PointerWatch(), 6 * 60_000).some(Boolean)).toBe(false);
  });
  it('forget のあとは、最初から数え直す', () => {
    const w = new PointerWatch();
    expect(clicks(RECORDED, 1, w).at(-1)).toBe(true);
    w.forget();
    expect(clicks(RECORDED.slice(0, 3), 1, w)).toEqual([false, false, false]);
  });
});

describe('保留の決まり', () => {
  it('本人確認のあと30分は、ポインタの動きでは保留にしない。確実な印は、すぐまた保留にする', () => {
    const now = Date.now();
    expect(holdsAgain('pointer', null, now)).toBe(true);
    expect(holdsAgain('pointer', new Date(now - POINTER_GRACE_MS + 1000), now)).toBe(false);
    expect(holdsAgain('pointer', new Date(now - POINTER_GRACE_MS - 1000), now)).toBe(true);
    for (const sign of ['claude_in_chrome', 'chatgpt', 'webdriver'] as const) expect(holdsAgain(sign, new Date(now), now)).toBe(true);
  });
  it('管理画面のスイッチと、環境変数 BOT_BLOCK=off で止められる', () => {
    expect(agentsAreStopped({ blockAgents: true })).toBe(true);
    expect(agentsAreStopped({ blockAgents: false })).toBe(false);
    process.env.BOT_BLOCK = 'off';
    try { expect(agentsAreStopped({ blockAgents: true })).toBe(false); } finally { delete process.env.BOT_BLOCK; }
  });
});
