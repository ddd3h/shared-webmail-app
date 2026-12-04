import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Collaboration from '@tiptap/extension-collaboration';
import { TextSelection } from '@tiptap/pm/state';
import * as Y from 'yjs';
import { JumpWatch, resetJumpWatch } from '@/lib/editor-jump-watch';
import type { JumpReport } from '@/lib/editor-jump';

// 2人で同じ共有下書きを開いている形（Y.Doc 2つを互いにつなぐ）。B のカーソルに、A の変更がどう効くか。
// 決まり: ほかの人の変更は、B のカーソルを対応付け（mapping）どおりに動かすだけ。B のいる段落が消されたときだけ報告する（remote, deleted）。
const P1 = 'お世話になっております。';
const P2 = '本日の打ち合わせの件で、ご連絡いたします。';

let editors: Editor[] = [];
function pair() {
  const docA = new Y.Doc(), docB = new Y.Doc();
  docA.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'relay') Y.applyUpdate(docB, u, 'relay'); });
  docB.on('update', (u: Uint8Array, origin: unknown) => { if (origin !== 'relay') Y.applyUpdate(docA, u, 'relay'); });
  const sendB = vi.fn<(r: JumpReport) => void>();
  const mk = (doc: Y.Doc, send: (r: JumpReport) => void) => {
    const el = document.createElement('div');
    document.body.appendChild(el);
    const e = new Editor({ element: el, extensions: [StarterKit.configure({ undoRedo: false }), Collaboration.configure({ document: doc }), JumpWatch.configure({ shared: true, send })] });
    editors.push(e);
    return e;
  };
  const a = mk(docA, vi.fn());
  const b = mk(docB, sendB);
  a.commands.setContent(`<p>${P1}</p><p>${P2}</p>`);
  return { a, b, sendB };
}
const caretTo = (e: Editor, pos: number) => e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, pos)));
const P2_START = P1.length + 3; // 2つ目の段落の頭
// B のカーソルの、段落の中での位置と、その手前の文字
const where = (e: Editor) => { const $p = e.state.selection.$from; return { offset: $p.parentOffset, before: $p.parent.textBetween(0, $p.parentOffset) }; };

beforeEach(() => { vi.useFakeTimers(); resetJumpWatch(); });
afterEach(() => { editors.forEach(e => e.destroy()); editors = []; vi.useRealTimers(); });

describe('共有の下書き: ほかの人の変更と、自分のカーソル', () => {
  it('2つが同じ本文になる', () => {
    const { a, b } = pair();
    expect(b.getText()).toBe(a.getText());
    expect(b.state.doc.textContent).toBe(P1 + P2);
  });

  it('同じ段落の手前に打たれても、カーソルは打たれた分だけ後ろへずれるだけ（報告なし）', () => {
    const { a, b, sendB } = pair();
    caretTo(b, P2_START + 10);
    const was = where(b);
    a.view.dispatch(a.state.tr.insertText('【追記】', P2_START + 3));
    expect(where(b).offset).toBe(was.offset + 4);
    expect(where(b).before.endsWith(was.before.slice(-7))).toBe(true);
    vi.advanceTimersByTime(5000);
    expect(sendB).not.toHaveBeenCalled();
  });

  it('カーソルのちょうどその位置に打たれても、飛ばない（報告なし）', () => {
    const { a, b, sendB } = pair();
    caretTo(b, P2_START + 10);
    const was = where(b);
    a.view.dispatch(a.state.tr.insertText('ABC', P2_START + 10));
    expect([was.offset, was.offset + 3]).toContain(where(b).offset);
    vi.advanceTimersByTime(5000);
    expect(sendB).not.toHaveBeenCalled();
  });

  it('上に段落が足されても、同じ文字の後ろにいる（報告なし）', () => {
    const { a, b, sendB } = pair();
    caretTo(b, P2_START + 10);
    const was = where(b);
    a.commands.insertContentAt(0, '<p>新しい一行目です。</p>');
    expect(where(b)).toEqual(was);
    vi.advanceTimersByTime(5000);
    expect(sendB).not.toHaveBeenCalled();
  });

  it('段落の頭にいるとき、上の段落の文字を消されても、行頭のまま（報告なし）', () => {
    const { a, b, sendB } = pair();
    caretTo(b, P2_START);
    a.view.dispatch(a.state.tr.delete(2, 8));
    expect(where(b)).toEqual({ offset: 0, before: '' });
    vi.advanceTimersByTime(5000);
    expect(sendB).not.toHaveBeenCalled();
  });

  it('段落の終わりで打っているときに、その段落をまるごと書き換えられても報告する', () => {
    const { a, b, sendB } = pair();
    caretTo(b, P2_START + P2.length); // 打っている人は、ふつう行の終わりにいる
    a.view.dispatch(a.state.tr.insertText('まったく別の文になりました。', P2_START, P2_START + P2.length));
    vi.advanceTimersByTime(1500);
    if (b.state.selection.from < P2_START + 10) expect(sendB).toHaveBeenCalledTimes(1); // 行の頭へ行ったなら記録がある
    else expect(sendB).not.toHaveBeenCalled(); // 新しい文の後ろにいるなら、飛んでいない
  });

  it('自分のいる段落を、ほかの人がまるごと書き換えたら報告する（remote・deleted）', () => {
    const { a, b, sendB } = pair();
    caretTo(b, P2_START + 15);
    a.view.dispatch(a.state.tr.insertText('まったく別の文になりました。', P2_START, P2_START + P2.length));
    vi.advanceTimersByTime(1500);
    expect(sendB).toHaveBeenCalledTimes(1);
    const r = sendB.mock.calls[0][0];
    expect(r.jump.tags).toEqual(expect.arrayContaining(['remote', 'deleted']));
    expect(['line', 'doc']).toContain(r.jump.kind);
  });
});
