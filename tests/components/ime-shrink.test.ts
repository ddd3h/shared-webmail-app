import { describe, it, expect, afterEach } from 'vitest';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { TextSelection } from '@tiptap/pm/state';

// While an IME composition is going on, the editor must not write to the text node the composition is in.
// Firefox keeps the place of the composition as ranges in that node; when the node's text is set again, they collapse to its start,
// and the next keystroke puts the composition at the start of the line (over the first characters of the line).
// prosemirror-view 1.42.8 did this when a character of the composition was deleted (Backspace while converting): it took the
// deletion for a Backspace key and ran the key handlers, and Tiptap's handler dispatches a transaction with the old text.
// Fixed in prosemirror-view 1.42.9 (no key is dispatched during a composition).
let editor: Editor | null = null;
afterEach(() => { editor?.destroy(); editor = null; });

const settle = () => new Promise(r => setTimeout(r, 30));

describe('IME の変換中', () => {
  it('変換中の文字を消しても、エディタはその行の文字を書き直さない（Firefox で変換が行の頭へ飛ぶ原因）', async () => {
    // jsdom has no layout: the editor's scroll to the caret asks for boxes
    const R = Range.prototype as unknown as { getClientRects?: () => unknown; getBoundingClientRect?: () => unknown };
    R.getClientRects ??= () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] });
    R.getBoundingClientRect ??= () => ({ top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 });
    const el = document.createElement('div');
    document.body.appendChild(el);
    editor = new Editor({ element: el, extensions: [StarterKit], content: '<p>一行目です</p><p>二行目を打っています</p>' });
    const view = editor.view;
    view.focus();
    const end = editor.state.doc.content.size - 1;
    view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, end)));
    const node = view.dom.querySelectorAll('p')[1].firstChild as Text;
    const lineLength = node.nodeValue!.length;
    const sel = document.getSelection()!;
    sel.collapse(node, lineLength);

    // every time the text of a node in the editor is set as a whole (what makes the ranges in it collapse)
    const writes: string[] = [];
    const desc = Object.getOwnPropertyDescriptor(Node.prototype, 'nodeValue')!;
    Object.defineProperty(Node.prototype, 'nodeValue', { ...desc, set(v: string) { if (view.dom.contains(this)) writes.push(String(v)); desc.set!.call(this, v); } });
    try {
      // stands for the browser's own mark of where the composition is
      const ime = document.createRange();
      ime.setStart(node, lineLength);
      ime.setEnd(node, lineLength);
      let len = 0;
      const key = () => view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Process', keyCode: 229, bubbles: true, cancelable: true }));
      key();
      view.dom.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }));
      const update = async (text: string) => {
        key();
        view.dom.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: text }));
        const at = ime.startOffset; // the browser replaces the composition from where its mark starts
        node.replaceData(at, len, text);
        len = text.length;
        ime.setStart(node, at);
        ime.setEnd(node, at + len);
        sel.collapse(node, at + len);
        (view as unknown as { domObserver: { flush(): void } }).domObserver.flush();
        await settle();
      };
      for (const text of ['あ', 'あい', 'あいう', 'あい', 'あ']) await update(text); // the last two: Backspace while converting
      expect(writes).toEqual([]);
      expect(ime.startOffset).toBe(lineLength);
      expect(view.dom.querySelectorAll('p')[1].textContent).toBe('二行目を打っていますあ');
      expect(editor.state.selection.from).toBe(end + 1);
      view.dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'あ' }));
      await settle();
      expect(editor.getText()).toBe('一行目です\n\n二行目を打っていますあ');
    } finally {
      Object.defineProperty(Node.prototype, 'nodeValue', desc);
    }
  });
});
