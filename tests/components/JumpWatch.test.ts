import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TextSelection } from '@tiptap/pm/state';
import { JumpWatch, resetJumpWatch } from '@/lib/editor-jump-watch';
import type { JumpReport } from '@/lib/editor-jump';

// The recorder of the caret jumping to the start (lib/editor-jump-watch.ts), on a real editor.
const TEXT = 'お世話になっております。本日の打ち合わせの件です。';

let editors: Editor[] = [];
function make(send: (r: JumpReport) => void) {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const editor = new Editor({ element: el, extensions: [StarterKit, JumpWatch.configure({ shared: false, send })], content: `<p>${TEXT}</p><p>${TEXT}</p>` });
  editors.push(editor);
  return editor;
}
const key = (editor: Editor, k: string, init: KeyboardEventInit = {}) => editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
const caretTo = (editor: Editor, pos: number) => editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos)));
const typeAt = (editor: Editor, text: string) => editor.view.dispatch(editor.state.tr.insertText(text));

beforeEach(() => { vi.useFakeTimers(); resetJumpWatch(); });
afterEach(() => { editors.forEach(e => e.destroy()); editors = []; vi.useRealTimers(); });

describe('JumpWatch', () => {
  it('打っている途中に先頭へ飛ぶと、1.5秒後に1回だけ報告し、打った文字は入っていない', () => {
    const send = vi.fn();
    const editor = make(send);
    caretTo(editor, editor.state.doc.content.size - 1);
    key(editor, 'k');
    typeAt(editor, 'かきくけこ');
    key(editor, ' ');
    caretTo(editor, 1); // the jump
    expect(send).not.toHaveBeenCalled(); // waits to see what comes after
    key(editor, 'Enter');
    vi.advanceTimersByTime(1500);
    expect(send).toHaveBeenCalledTimes(1);
    const r: JumpReport = send.mock.calls[0][0];
    expect(r.jump).toMatchObject({ to: 1, start: 1, docChanged: false });
    expect(r.jump.tags).not.toContain('range');
    expect(r.jump.from).toBeGreaterThan(40);
    expect(r.jump.tags).toContain('typing');
    expect(r.jump.tags).not.toContain('nav');
    const kinds = r.events.map(e => `${e[1]}:${e[2]}`);
    expect(kinds).toEqual(expect.arrayContaining(['kd:char', 'kd:Space', 'jump:', 'kd:Enter']));
    const after = r.events.find(e => e[1] === 'kd' && e[2] === 'Enter')!;
    expect(after[0]).toBeGreaterThanOrEqual(0); // what came after the jump is in it too
    const json = JSON.stringify(r);
    expect(json).not.toContain('かきくけこ');
    expect(json).not.toContain('お世話');
  });

  it('矢印キーやクリックで先頭・行頭へ行ったのは、わざと動かしたので報告しない', () => {
    const send = vi.fn();
    const editor = make(send);
    caretTo(editor, 30);
    key(editor, 'ArrowUp', { metaKey: true });
    caretTo(editor, 1);
    caretTo(editor, 40);
    editor.view.dom.dispatchEvent(new Event('touchstart', { bubbles: true }));
    caretTo(editor, 28); // 2つ目の段落の頭
    vi.advanceTimersByTime(5000);
    expect(send).not.toHaveBeenCalled();
  });

  it('押したままのドラッグ（0.8秒より長い）で先頭まで選んでも、わざと動かしたので報告しない', () => {
    const send = vi.fn();
    const editor = make(send);
    caretTo(editor, 40);
    editor.view.dom.dispatchEvent(new Event('touchstart', { bubbles: true }));
    vi.advanceTimersByTime(1000);
    for (const pos of [30, 20, 10, 1]) { caretTo(editor, pos); vi.advanceTimersByTime(20); }
    document.dispatchEvent(new Event('touchend', { bubbles: true }));
    vi.advanceTimersByTime(5000);
    expect(send).not.toHaveBeenCalled();
    caretTo(editor, 40);
    caretTo(editor, 1); // 指を離したあとの、入力も操作もない飛びは報告する
    vi.advanceTimersByTime(1500);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('pointer の印が付いた選択の移動（エディタがクリックから作ったもの）は報告しない', () => {
    const send = vi.fn();
    const editor = make(send);
    caretTo(editor, 40);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1)).setMeta('pointer', true));
    vi.advanceTimersByTime(5000);
    expect(send).not.toHaveBeenCalled();
  });

  it('同じ DOM の変化が続いても、記録は1つにまとめる（保存の印が押し出されない）', async () => {
    vi.useRealTimers();
    const editor = make(vi.fn());
    const { ring } = await import('@/lib/editor-jump-ring');
    caretTo(editor, 10);
    for (let i = 0; i < 30; i++) { typeAt(editor, 'あ'); await new Promise(r => setTimeout(r, 0)); }
    const mus = ring.filter(e => e.k === 'mu');
    expect(mus.length).toBeLessThan(5);
  });

  it('わざと動かした分は、ページで5回までの数に入らない', () => {
    const send = vi.fn();
    const editor = make(send);
    for (let i = 0; i < 8; i++) {
      caretTo(editor, 30);
      editor.view.dom.dispatchEvent(new Event('touchstart', { bubbles: true }));
      caretTo(editor, 1);
      document.dispatchEvent(new Event('touchend', { bubbles: true }));
      vi.advanceTimersByTime(31_000);
    }
    caretTo(editor, 30);
    caretTo(editor, 1); // 入力も操作もない飛び
    vi.advanceTimersByTime(1500);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('同じ段落の途中から、その段落の頭へ飛んだら kind=line で報告する', () => {
    const send = vi.fn();
    const editor = make(send);
    const second = TEXT.length + 3; // 2つ目の段落の頭
    caretTo(editor, second + 15);
    key(editor, 'k');
    typeAt(editor, 'あいう');
    caretTo(editor, second);
    vi.advanceTimersByTime(1500);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ v: 2, jump: { kind: 'line', to: second } });
  });

  it('自分で打つ操作（文字・Enter・範囲の打ち替え・行頭まで消す・段落をまとめる）では報告しない', () => {
    const send = vi.fn();
    const editor = make(send);
    const second = TEXT.length + 3;
    caretTo(editor, second + 10);
    typeAt(editor, 'あいうえお');
    editor.commands.splitBlock(); // Enter
    typeAt(editor, 'かきくけこ');
    editor.commands.splitBlock();
    const lineStart = editor.state.selection.from;
    typeAt(editor, 'さしすせそたちつてと');
    editor.view.dispatch(editor.state.tr.delete(lineStart, editor.state.selection.from)); // Cmd+Backspace
    typeAt(editor, 'なにぬねの');
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, lineStart, lineStart + 5)));
    typeAt(editor, 'は'); // 選んだ範囲を打ち替える
    editor.commands.joinBackward(); // 行頭で Backspace（前の段落とまとまる）
    caretTo(editor, lineStart + 1);
    editor.commands.joinBackward();
    vi.advanceTimersByTime(5000);
    expect(send).not.toHaveBeenCalled();
  });

  it('エディタが作っていない DOM の変更を読み込んで行頭へ動いたら、foreign の印と DOM の変化（mu）が付く', async () => {
    vi.useRealTimers();
    // jsdom has no layout: the editor's scroll to the caret asks a Range for its boxes
    const R = Range.prototype as unknown as { getClientRects?: () => unknown; getBoundingClientRect?: () => unknown };
    R.getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
    R.getBoundingClientRect ??= () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
    const send = vi.fn();
    const editor = make(send);
    const second = TEXT.length + 3;
    caretTo(editor, second + 15);
    // 拡張機能などが、2つ目の段落の文字を書き換えて、選択を段落の頭へ置いた
    const p = editor.view.dom.querySelectorAll('p')[1];
    const textNode = p.firstChild as Text;
    textNode.nodeValue = 'Hello, this is the translated sentence here.';
    const sel = document.getSelection()!;
    sel.collapse(textNode, 0);
    await new Promise(r => setTimeout(r, 50));
    (editor.view as unknown as { domObserver: { flush(): void } }).domObserver.flush();
    await new Promise(r => setTimeout(r, 1700));
    expect(send).toHaveBeenCalledTimes(1);
    const r: JumpReport = send.mock.calls[0][0];
    expect(r.jump.tags).toContain('foreign');
    expect(r.events.some(e => e[1] === 'mu' && e[2].includes('c'))).toBe(true);
    expect(JSON.stringify(r)).not.toContain('translated');
  });

  it('30秒のうちの2回目は送らない（ページで5回まで）', () => {
    const send = vi.fn();
    const editor = make(send);
    for (let i = 0; i < 8; i++) {
      caretTo(editor, 30);
      caretTo(editor, 1);
      vi.advanceTimersByTime(1500);
      if (i === 0) { // a second jump within 30 s
        caretTo(editor, 30);
        caretTo(editor, 1);
        vi.advanceTimersByTime(1500);
      }
      expect(send).toHaveBeenCalledTimes(Math.min(i + 1, 5));
      vi.advanceTimersByTime(30_000);
    }
  });

  it('1行目で少し戻るだけ（IME の変換）や、選んだ範囲の打ち替えは報告しない', () => {
    const send = vi.fn();
    const editor = make(send);
    caretTo(editor, 12);
    caretTo(editor, 9);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, 40)));
    typeAt(editor, 'あ');
    vi.advanceTimersByTime(5000);
    expect(send).not.toHaveBeenCalled();
  });

  it('変換中の文節が範囲で選ばれていたところから先頭へ飛んでも報告し、range の印が付く', () => {
    const send = vi.fn();
    const editor = make(send);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 40, 43)));
    caretTo(editor, 1);
    vi.advanceTimersByTime(1500);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].jump).toMatchObject({ from: 40, to: 1 });
    expect(send.mock.calls[0][0].jump.tags).toContain('range');
  });

  it('報告を待っている間に閉じられたら、その場で送る', () => {
    const send = vi.fn();
    const editor = make(send);
    caretTo(editor, 30);
    caretTo(editor, 1);
    editor.destroy();
    editors = editors.filter(e => e !== editor);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].events.map((e: unknown[]) => e[1])).toContain('de');
  });
});
