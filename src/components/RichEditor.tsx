'use client';
import { forwardRef, useImperativeHandle, useEffect, useRef, useState } from 'react';
import { useEditor, EditorContent, Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { TextStyle } from '@tiptap/extension-text-style';
import { Color } from '@tiptap/extension-color';
import TextAlign from '@tiptap/extension-text-align';
import Image from '@tiptap/extension-image';
import Collaboration from '@tiptap/extension-collaboration';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import CollaborationCaret from '@tiptap/extension-collaboration-caret';
import { Extension } from '@tiptap/core';
import { DOMParser as PMDOMParser } from '@tiptap/pm/model';
import DOMPurify from 'dompurify';
import type * as Y from 'yjs';
import type { Awareness } from 'y-protocols/awareness';
import { collabSignature, collabUsersFromStates, type CollabUser } from '@/lib/collab-users';
import { JumpWatch } from '@/lib/editor-jump-watch';

const PURIFY_CONFIG = {
  ALLOWED_TAGS: [
    'a', 'b', 'blockquote', 'br', 'code', 'col', 'colgroup', 'dd', 'del', 'div', 'dl', 'dt',
    'em', 'figcaption', 'figure', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img',
    'ins', 'kbd', 'li', 'mark', 'ol', 'p', 'pre', 'q', 's', 'small', 'span', 'strong',
    'sub', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'u', 'ul', 'wbr',
  ],
  ALLOWED_ATTR: [
    'href', 'src', 'alt', 'title', 'target', 'rel', 'style', 'width', 'height',
    'colspan', 'rowspan', 'align', 'valign', 'border', 'cellpadding', 'cellspacing',
    'start', 'type', 'span', 'datetime',
  ],
  ALLOW_DATA_ATTR: false,
  FORCE_BODY: true,
};

function purify(html: string): string {
  if (typeof window === 'undefined') return '';
  return DOMPurify.sanitize(html, PURIFY_CONFIG) as string;
}

// Serializing an empty blank-line paragraph (from pressing Enter twice) produces
// bare <p></p> — browsers collapse its margins into neighboring paragraphs, so the
// visual gap becomes identical to a single Enter once rendered outside the live
// editor (sent mail, other clients). Force a <br> so the blank line keeps its height.
function normalizeEmptyParagraphs(html: string): string {
  return html.replace(/<p([^>]*)>(?:\s|&nbsp;)*<\/p>/g, '<p$1><br></p>');
}

// Custom FontSize extension using TextStyle marks
const FontSize = Extension.create({
  name: 'fontSize',
  addGlobalAttributes() {
    return [{
      types: ['textStyle'],
      attributes: {
        fontSize: {
          default: null,
          parseHTML: el => el.style.fontSize || null,
          renderHTML: attrs => attrs.fontSize ? { style: `font-size: ${attrs.fontSize}` } : {},
        },
      },
    }];
  },
  addCommands() {
    return {
      setFontSize: (size: string) => ({ chain }: any) =>
        chain().setMark('textStyle', { fontSize: size }).run(),
      unsetFontSize: () => ({ chain }: any) =>
        chain().setMark('textStyle', { fontSize: null }).removeEmptyTextStyle().run(),
    };
  },
});

export type RichEditorHandle = {
  getHTML: () => string;
  getText: () => string;
  focus: () => void;
  setHTML: (html: string) => void;
  isEmpty: () => boolean;
};

export type { CollabUser } from '@/lib/collab-users';

type Props = {
  placeholder?: string;
  minHeight?: number;
  initialHTML?: string;
  onInput?: () => void;
  // shared drafts: the doc the editor is bound to, and who is here (carets). Both stay the same while the room
  // is joined later, so the editor is not rebuilt when that happens.
  ydoc?: Y.Doc;
  awareness?: Awareness;
  // shared drafts: the HTML to start an empty doc with (text carried over from the plain editor, a forwarded message, ...)
  seedHTML?: string;
  onSeeded?: () => void;
  currentUser?: { name: string; color: string; id?: string };
  onCollaboratorsChange?: (users: CollabUser[]) => void;
};

const PALETTE_COLORS = [
  '#000000', '#374151', '#6b7280', '#9ca3af', '#ffffff',
  '#ef4444', '#f97316', '#eab308', '#22c55e', '#3b82f6',
  '#8b5cf6', '#ec4899', '#06b6d4', '#14b8a6', '#a16207',
];

const FONT_SIZES = [9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72, 96, 144, 288];

const RichEditor = forwardRef<RichEditorHandle, Props>(
  ({ placeholder, minHeight = 160, initialHTML, onInput, ydoc, awareness, seedHTML, onSeeded, currentUser, onCollaboratorsChange }, ref) => {
    const seedRef = useRef({ seedHTML, onSeeded });
    seedRef.current = { seedHTML, onSeeded };
    const extensions = [
      // StarterKit v3 already bundles link & underline — configure them here
      // instead of adding separate extensions (which caused duplicate-name warnings).
      StarterKit.configure({
        undoRedo: ydoc ? false : undefined,
        link: { openOnClick: false },
      }),
      TextStyle,
      Color,
      FontSize,
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      Image,
      // records the caret jumping to the start of the body while typing (only looks; see lib/editor-jump-watch.ts)
      JumpWatch.configure({ shared: !!ydoc }),
      ...(ydoc
        ? [
            Collaboration.configure({ document: ydoc }),
            ...(awareness && currentUser
              ? [CollaborationCaret.configure({ provider: { awareness }, user: currentUser })]
              : []),
          ]
        : []),
    ];

    const editor = useEditor({
      extensions,
      immediatelyRender: false, // client-only (dynamic ssr:false) — avoids hydration warning
      content: ydoc ? undefined : (initialHTML ? purify(initialHTML) : ''),
      // Only what is typed here counts as an edit (and saves the draft): the text that arrives from the others does not.
      onUpdate: ({ transaction }) => {
        if ((transaction.getMeta(ySyncPluginKey) as { isChangeOrigin?: boolean } | undefined)?.isChangeOrigin) return;
        onInput?.();
      },
      onCreate: ({ editor: ed }) => {
        const { seedHTML: seed, onSeeded: done } = seedRef.current;
        if (!ydoc || !seed) return;
        if (ed.isEmpty) ed.commands.setContent(purify(seed));
        done?.();
      },
      editorProps: {
        attributes: {
          class: 'prose prose-sm max-w-none focus:outline-hidden leading-relaxed text-base',
          style: `min-height: ${minHeight}px; color: #111827; padding: 12px;`,
          'data-placeholder': placeholder ?? '',
          'aria-label': placeholder ?? '本文',
        },
        handlePaste(view, event) {
          // IMPORTANT: use `view` (the live ProseMirror EditorView ProseMirror hands
          // us for THIS event), not the outer `editor` closure variable. When this
          // editor has a non-empty useEditor() deps array (ydoc/awareness, for
          // collaborative team drafts), Tiptap's react bindings only recreate the
          // editor on dep changes and never re-sync editorProps into the live
          // instance — so a closure-captured `editor` can end up permanently
          // pointing at an already-destroyed instance the moment ydoc/awareness
          // resolve, throwing "commandManager is null" on every future paste.
          // `view` has no such staleness: ProseMirror always passes the current one.
          const types = event.clipboardData?.types ?? [];
          const hasText = types.includes('text/html') || types.includes('text/plain');

          // Only treat this as an image paste when there's no text representation —
          // rich sources (Word, web pages) often also place a bitmap snapshot of the
          // selection on the clipboard alongside the real text/html, and picking the
          // image first silently swallowed the text paste.
          if (!hasText) {
            const items = Array.from(event.clipboardData?.items ?? []);
            const imgItem = items.find(i => i.type.startsWith('image/'));
            if (imgItem) {
              event.preventDefault();
              const file = imgItem.getAsFile();
              if (!file) return true;
              const reader = new FileReader();
              reader.onload = () => {
                const imageType = view.state.schema.nodes.image;
                if (!imageType) return;
                const node = imageType.create({ src: reader.result as string });
                view.dispatch(view.state.tr.replaceSelectionWith(node));
                onInput?.();
              };
              reader.readAsDataURL(file);
              return true;
            }
          }

          if (types.includes('text/html')) {
            event.preventDefault();
            const raw = event.clipboardData!.getData('text/html');
            const plain = event.clipboardData!.getData('text/plain');

            const insertHtml = (html: string) => {
              const dom = document.createElement('div');
              dom.innerHTML = html;
              const slice = PMDOMParser.fromSchema(view.state.schema).parseSlice(dom, { preserveWhitespace: true });
              view.dispatch(view.state.tr.replaceSelection(slice));
            };

            // Real-world pasted HTML (Word, Google Docs, news sites) is often messy
            // enough that even after sanitizing it doesn't cleanly fit the editor's
            // schema — parsing/inserting it can throw. Any failure in the rich-HTML
            // path falls back to inserting plain text so paste never silently no-ops.
            const insertPlainFallback = () => {
              if (!plain) return;
              const escaped = plain
                .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
                .replace(/\n/g, '<br>');
              insertHtml(escaped);
            };

            try {
              const sanitized = purify(raw);
              if (sanitized.replace(/<[^>]+>/g, '').trim() === '') {
                insertPlainFallback();
              } else {
                insertHtml(sanitized);
              }
            } catch (e) {
              console.warn('[RichEditor] rich paste failed, falling back to plain text', e);
              insertPlainFallback();
            }
            onInput?.();
            return true;
          }

          return false;
        },
      },
    }, [ydoc, awareness]); // a shared doc of its own: made when a shared mailbox is chosen, not when the room is joined

    useEffect(() => {
      if (!ydoc && editor && initialHTML && !editor.isEmpty) return;
      if (!ydoc && editor && initialHTML) {
        editor.commands.setContent(purify(initialHTML));
      }
    }, [initialHTML]); // eslint-disable-line react-hooks/exhaustive-deps

    // Keep the collaboration cursor label in sync when the display name resolves
    // after the editor (and its awareness state) was already created.
    useEffect(() => {
      if (awareness && currentUser) {
        awareness.setLocalStateField('user', currentUser);
      }
    }, [awareness, currentUser]);

    // Text colour palette: opened by tap/click so it is reachable on touch devices too.
    const [colorOpen, setColorOpen] = useState(false);
    const colorRef = useRef<HTMLDivElement>(null);
    // Placeholder overlay: ProseMirror keeps an empty <p><br></p> in the editable node,
    // so the CSS `:empty::before` placeholder never shows. Render it ourselves instead.
    const [showPlaceholder, setShowPlaceholder] = useState(false);
    useEffect(() => {
      if (!editor) return;
      const sync = () => setShowPlaceholder(editor.isEmpty);
      sync();
      editor.on('transaction', sync);
      return () => { editor.off('transaction', sync); };
    }, [editor]);
    useEffect(() => {
      if (!colorOpen) return;
      function onDown(e: MouseEvent) {
        if (colorRef.current && !colorRef.current.contains(e.target as Node)) setColorOpen(false);
      }
      function onKey(e: KeyboardEvent) {
        if (e.key === 'Escape') setColorOpen(false);
      }
      document.addEventListener('mousedown', onDown);
      document.addEventListener('keydown', onKey);
      return () => {
        document.removeEventListener('mousedown', onDown);
        document.removeEventListener('keydown', onKey);
      };
    }, [colorOpen]);

    // Report the set of connected collaborators (from awareness) to the parent
    // so it can render presence avatars.
    useEffect(() => {
      if (!awareness || !onCollaboratorsChange) return;
      const aw = awareness;
      // 'change' fires on every caret move (each person's caret is in their state), so on every keystroke.
      // Only a different list of people is passed on: otherwise each keystroke redraws the whole compose screen.
      let last: string | null = null;
      const update = () => {
        const users = collabUsersFromStates(aw.getStates());
        const sig = collabSignature(users);
        if (sig === last) return;
        last = sig;
        onCollaboratorsChange(users);
      };
      update();
      aw.on('change', update);
      return () => aw.off('change', update);
    }, [awareness, onCollaboratorsChange]);

    useImperativeHandle(ref, () => ({
      getHTML: () => normalizeEmptyParagraphs(editor?.getHTML() ?? ''),
      getText: () => editor?.getText() ?? '',
      focus: () => { editor?.commands.focus(); },
      setHTML: (html: string) => { editor?.commands.setContent(purify(html)); },
      isEmpty: () => editor?.isEmpty ?? true,
    }), [editor]);

    if (!editor) return null;

    const ToolBtn = ({
      onClick, title, children, active,
    }: { onClick: () => void; title: string; children: React.ReactNode; active?: boolean }) => (
      <button
        type="button"
        onMouseDown={(e) => { e.preventDefault(); onClick(); }}
        title={title}
        aria-label={title}
        aria-pressed={active}
        className={`inline-flex items-center justify-center shrink-0 h-10 w-10 sm:h-auto sm:w-auto sm:min-h-0 sm:min-w-0 px-2 py-1 rounded-lg sm:rounded text-sm transition-colors select-none focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 ${
          active ? 'bg-blue-100 text-blue-700' : 'text-gray-600 hover:bg-gray-200 hover:text-gray-900'
        }`}
      >
        {children}
      </button>
    );

    return (
      <div className="border border-gray-200 rounded-lg focus-within:ring-2 focus-within:ring-blue-500 focus-within:border-blue-500">
        {/* Toolbar */}
        <div role="toolbar" aria-label="書式設定" className="flex flex-wrap sm:flex-nowrap items-center gap-0.5 px-2 py-1.5 border-b border-gray-200 bg-gray-50 rounded-t-lg">
          <ToolBtn onClick={() => editor.chain().focus().toggleBold().run()} title="太字 (Ctrl+B)" active={editor.isActive('bold')}>
            <strong>B</strong>
          </ToolBtn>
          <ToolBtn onClick={() => editor.chain().focus().toggleItalic().run()} title="斜体 (Ctrl+I)" active={editor.isActive('italic')}>
            <em>I</em>
          </ToolBtn>
          <ToolBtn onClick={() => editor.chain().focus().toggleUnderline().run()} title="下線 (Ctrl+U)" active={editor.isActive('underline')}>
            <span className="underline">U</span>
          </ToolBtn>
          <ToolBtn onClick={() => editor.chain().focus().toggleStrike().run()} title="取り消し線" active={editor.isActive('strike')}>
            <span className="line-through">S</span>
          </ToolBtn>

          <div aria-hidden="true" className="w-px h-5 bg-gray-300 mx-1 shrink-0" />

          {/* Font size */}
          <select
            defaultValue="12"
            aria-label="フォントサイズ"
            onChange={(e) => {
              editor.chain().focus().setFontSize(`${e.target.value}pt`).run();
            }}
            onMouseDown={(e) => e.stopPropagation()}
            className="shrink-0 h-10 sm:h-auto text-xs border border-gray-200 rounded-lg sm:rounded-sm px-2 sm:px-1.5 py-1 bg-white text-gray-600 cursor-pointer hover:border-gray-300 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500"
            title="フォントサイズ (pt)"
          >
            {FONT_SIZES.map(pt => <option key={pt} value={pt}>{pt}pt</option>)}
          </select>

          {/* Text color */}
          <div className="relative shrink-0" ref={colorRef}>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setColorOpen(v => !v)}
              title="文字色"
              aria-label="文字色"
              aria-haspopup="true"
              aria-expanded={colorOpen}
              className={`inline-flex items-center justify-center min-w-10 sm:min-w-0 h-10 sm:h-auto px-2 py-1 rounded-lg sm:rounded text-sm text-gray-600 hover:bg-gray-200 select-none focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 ${colorOpen ? 'bg-blue-100 text-blue-700' : ''}`}
            >
              <span className="font-bold leading-none" style={{ borderBottom: '3px solid #ef4444' }}>A</span>
              <svg className="w-2 h-2 ml-0.5" viewBox="0 0 8 6" fill="currentColor"><path d="M4 6L0 0h8z" /></svg>
            </button>
            {colorOpen && (
              <>
                {/* On phones the palette can reach the fixed bottom bar; catch the first outside tap instead of following it. */}
                <div aria-hidden="true" className="fixed inset-0 z-50 sm:hidden" onMouseDown={e => e.stopPropagation()} onClick={() => setColorOpen(false)} />
                <div className="absolute top-full right-0 sm:left-0 sm:right-auto mt-1 z-[60] bg-white border border-gray-200 rounded-xl shadow-xl p-3 w-64 sm:w-56">
                  <p className="text-xs text-gray-500 mb-2 font-medium">文字色</p>
                  <div className="grid grid-cols-5 gap-1.5 mb-2">
                    {PALETTE_COLORS.map(c => (
                      <button
                        key={c}
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          editor.chain().focus().setColor(c).run();
                          onInput?.();
                          setColorOpen(false);
                        }}
                        title={c}
                        aria-label={`文字色 ${c}`}
                        className="w-10 h-10 sm:w-7 sm:h-7 rounded-md border border-gray-200 hover:scale-110 transition-transform cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500"
                        style={{ backgroundColor: c }}
                      />
                    ))}
                  </div>
                  <div>
                    <p className="text-xs text-gray-500 mb-1">カスタム</p>
                    <input
                      type="color"
                      aria-label="カスタム文字色"
                      className="w-full h-10 sm:h-7 rounded-sm cursor-pointer border border-gray-200"
                      defaultValue="#000000"
                      onMouseDown={(e) => e.stopPropagation()}
                      onChange={(e) => { editor.chain().focus().setColor(e.target.value).run(); onInput?.(); setColorOpen(false); }}
                    />
                  </div>
                </div>
              </>
            )}
          </div>

          <div aria-hidden="true" className="w-px h-5 bg-gray-300 mx-1 shrink-0" />

          <ToolBtn onClick={() => editor.chain().focus().setTextAlign('left').run()} title="左揃え" active={editor.isActive({ textAlign: 'left' })}>
            <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor"><path d="M2 4h12v1.5H2zm0 3h8v1.5H2zm0 3h12v1.5H2zm0 3h8v1.5H2z" /></svg>
          </ToolBtn>
          <ToolBtn onClick={() => editor.chain().focus().setTextAlign('center').run()} title="中央揃え" active={editor.isActive({ textAlign: 'center' })}>
            <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor"><path d="M2 4h12v1.5H2zm2 3h8v1.5H4zm-2 3h12v1.5H2zm2 3h8v1.5H4z" /></svg>
          </ToolBtn>

          <div aria-hidden="true" className="w-px h-5 bg-gray-300 mx-1 shrink-0" />

          <ToolBtn onClick={() => editor.chain().focus().toggleBlockquote().run()} title="引用を挿入" active={editor.isActive('blockquote')}>
            <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor"><path d="M3.5 5C2.67 5 2 5.67 2 6.5v2C2 9.33 2.67 10 3.5 10H5v.5c0 .83-.67 1.5-1.5 1.5H3v1.5h.5c1.66 0 3-1.34 3-3V6.5C6.5 5.67 5.83 5 5 5H3.5zm7 0C9.67 5 9 5.67 9 6.5v2c0 .83.67 1.5 1.5 1.5H12v.5c0 .83-.67 1.5-1.5 1.5H10v1.5h.5c1.66 0 3-1.34 3-3V6.5c0-.83-.67-1.5-1.5-1.5h-1.5z" /></svg>
          </ToolBtn>
          <ToolBtn onClick={() => editor.chain().focus().toggleBulletList().run()} title="箇条書き" active={editor.isActive('bulletList')}>
            <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor"><circle cx="2.5" cy="4.5" r="1" /><path d="M5 4h9v1H5zm-2.5 4c-.55 0-1 .45-1 1s.45 1 1 1 1-.45 1-1-.45-1-1-1zm2.5.5h9v1H5zm-2.5 3.5c-.55 0-1 .45-1 1s.45 1 1 1 1-.45 1-1-.45-1-1-1zm2.5.5h9v1H5z" /></svg>
          </ToolBtn>
          <ToolBtn
            onClick={() => {
              const url = prompt('URLを入力してください:', 'https://');
              if (url) editor.chain().focus().setLink({ href: url }).run();
            }}
            title="リンクを挿入"
            active={editor.isActive('link')}
          >
            <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M6.5 9.5a3.5 3.5 0 005 0l2-2a3.5 3.5 0 00-5-5l-1 1" /><path d="M9.5 6.5a3.5 3.5 0 00-5 0l-2 2a3.5 3.5 0 005 5l1-1" /></svg>
          </ToolBtn>

          <div aria-hidden="true" className="w-px h-5 bg-gray-300 mx-1 shrink-0" />

          <ToolBtn onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()} title="書式をクリア">
            <svg className="w-3.5 h-3.5" viewBox="0 0 16 16" fill="currentColor"><path d="M3.27 1L2 2.27l5.11 5.11L4 13h2.5l1.64-3.89L13.73 15 15 13.73 3.27 1zm1.15 2.38L12 11l-1.5 2H8l1.5-3.5-5.08-4.12z" /></svg>
          </ToolBtn>

        </div>

        {/* Editor area */}
        <div className="relative rounded-b-lg overflow-hidden">
          <EditorContent editor={editor} />
          {placeholder && showPlaceholder && (
            <div aria-hidden="true" className="pointer-events-none select-none absolute left-3 top-3 right-3 text-base leading-relaxed text-gray-400">
              {placeholder}
            </div>
          )}
        </div>
      </div>
    );
  },
);

RichEditor.displayName = 'RichEditor';
export default RichEditor;
