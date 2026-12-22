'use client';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';

// Dialogs can open on top of each other (for example the password check over a page's form).
// Keep them in one stack so only the topmost one answers Escape, and the page behind does not scroll until all are closed.
const layers: symbol[] = [];
let savedOverflow: string | null = null;

export function useModalLayer(active: boolean, onClose?: () => void) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const idRef = useRef<symbol | null>(null);
  if (!idRef.current) idRef.current = Symbol('dialog');

  useEffect(() => {
    if (!active) return;
    const id = idRef.current!;
    layers.push(id);
    if (layers.length === 1) {
      savedOverflow = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || layers[layers.length - 1] !== id) return;
      if (!closeRef.current) return;
      e.preventDefault();
      e.stopImmediatePropagation(); // the page below (its own modal or menu) stays open
      closeRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      const i = layers.lastIndexOf(id);
      if (i >= 0) layers.splice(i, 1);
      if (layers.length === 0 && savedOverflow !== null) {
        document.body.style.overflow = savedOverflow;
        savedOverflow = null;
      }
    };
  }, [active]);
}

// Keep keyboard focus inside the dialog while it is open, and put it back where it was when the dialog closes.
export function useFocusTrap(ref: RefObject<HTMLElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) return;
    const node = ref.current;
    if (!node) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusables = () => Array.from(node.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter(el => el.getClientRects().length > 0);
    if (!node.contains(document.activeElement)) {
      const first = focusables()[0];
      (first ?? node).focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const els = focusables();
      if (els.length === 0) { e.preventDefault(); node.focus(); return; }
      const first = els[0];
      const last = els[els.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !node.contains(document.activeElement)) { e.preventDefault(); last.focus(); }
      } else if (document.activeElement === last || !node.contains(document.activeElement)) {
        e.preventDefault(); first.focus();
      }
    };
    node.addEventListener('keydown', onKey);
    return () => {
      node.removeEventListener('keydown', onKey);
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
  }, [ref, active]);
}

// A dialog that slides up on phones and sits in the middle on desktop; clicking the dark area or pressing Escape closes it.
export default function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);
  useModalLayer(true, onClose);
  useFocusTrap(panelRef, true);

  return (
    <div className="fixed inset-0 z-70 flex items-end md:items-center justify-center bg-black/40 p-0 md:p-4" onClick={onClose}>
      <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="w-full focus:outline-hidden md:max-w-lg max-h-[90vh] overflow-y-auto overscroll-contain rounded-t-2xl md:rounded-2xl bg-white p-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] md:pb-4 shadow-xl" onClick={e => e.stopPropagation()}>
        <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-gray-300 md:hidden" />
        <h3 className="text-base font-semibold text-gray-900 mb-3">{title}</h3>
        {children}
      </div>
    </div>
  );
}
