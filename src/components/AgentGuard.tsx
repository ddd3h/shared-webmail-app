'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import AddressCheck, { type AddressResult } from '@/components/AddressCheck';
import { useFocusTrap } from '@/components/Modal';
import { agentProofDone, onAgentHeld } from '@/lib/agent-cover';
import { PointerWatch, certainSign, type AgentSign } from '@/lib/agent-signals';

// Stops AI agents that operate the browser (docs/24_security.md): looks for the signs of one (lib/agent-signals.ts), tells the server WHICH sign it
// found (never where the pointer was or what was typed), and closes the screen. A signed-in person gets it back with the passkey or the password,
// once the agent is stopped (the server holds the session until then, see lib/agent-hold.ts). On the pages without a session (login) the
// screen opens again by itself when the agent is gone.
const CHECK_EVERY_MS = 1000;
const LOST_ON = ['blur', 'visibilitychange', 'pointercancel', 'dragend', 'contextmenu'] as const;
// pressing one of these opens a list or a calendar of the browser itself, and the page does not see the pointer move inside it
const OPENS_OWN_WINDOW = 'select, input[type=date], input[type=time], input[type=month], input[type=datetime-local], input[type=color], input[type=file]';
const isConfirmPage = () => window.location.pathname === '/confirm-address'; // that page asks for the proof itself

export default function AgentGuard() {
  const [cover, setCover] = useState<'session' | 'outside' | null>(null);
  const covered = useRef(cover);
  covered.current = cover;
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box, cover !== null);

  // what is behind the cover is out of reach too: not only for the eye, but for whatever reads the page (see globals.css). It keeps its place and its text.
  useEffect(() => {
    document.documentElement.toggleAttribute('data-agent-held', cover !== null);
    return () => { document.documentElement.removeAttribute('data-agent-held'); };
  }, [cover]);

  useEffect(() => {
    const pointer = new PointerWatch();
    let off = false;     // the admin switched the stop off: nothing more to do on this page
    let asking = false;

    async function report(sign: AgentSign) {
      if (off || asking || covered.current || isConfirmPage()) return;
      asking = true;
      pointer.forget();
      try {
        const res = await fetch('/api/auth/agent-report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sign, path: window.location.pathname.slice(0, 200) }) });
        if (!res.ok) return; // (the certain signs are looked for again in a moment)
        const a = (await res.json()) as { enabled: boolean; held: boolean; signed_in: boolean };
        if (!a.enabled) { off = true; stop(); }
        else if (a.held) setCover('session');
        else if (!a.signed_in && sign !== 'pointer') setCover('outside');
      } catch { /* offline: looked for again in a moment */ } finally { asking = false; }
    }

    function check() {
      const sign = certainSign();
      if (sign) void report(sign);
      else if (covered.current === 'outside') setCover(null);
    }

    const onMove = (e: PointerEvent) => { if (e.isTrusted && e.pointerType === 'mouse') pointer.move({ x: e.clientX, y: e.clientY }, e.getCoalescedEvents().length); };
    const onDown = (e: PointerEvent) => {
      check();
      if (!e.isTrusted) return;
      if (e.pointerType !== 'mouse') { pointer.lost(); return; }
      if (pointer.press({ x: e.clientX, y: e.clientY }, performance.now())) void report('pointer');
      if (e.target instanceof Element && e.target.closest(OPENS_OWN_WINDOW)) pointer.lost();
    };
    // out of the window, over a frame (the text of a mail), while something is dragged, in a context menu: the way from there on is not seen
    const onOut = (e: PointerEvent) => { if (!e.relatedTarget || e.relatedTarget instanceof HTMLIFrameElement) pointer.lost(); };
    // (a field that loses the focus also sends a blur through here: only that of the window counts)
    const onLost = (e: Event) => { if (e.type !== 'blur' || e.target === window) pointer.lost(); };
    // without it a busy page looks like a jumping pointer: such a browser is judged by the certain signs alone
    const judgesPointer = typeof PointerEvent !== 'undefined' && 'getCoalescedEvents' in PointerEvent.prototype;

    const passive = { capture: true, passive: true } as const;
    const timer = window.setInterval(check, CHECK_EVERY_MS);
    if (judgesPointer) {
      window.addEventListener('pointermove', onMove, passive);
      window.addEventListener('pointerdown', onDown, passive);
      window.addEventListener('pointerout', onOut, passive);
      for (const type of LOST_ON) window.addEventListener(type, onLost, passive);
    }
    function stop() {
      window.clearInterval(timer);
      window.removeEventListener('pointermove', onMove, passive);
      window.removeEventListener('pointerdown', onDown, passive);
      window.removeEventListener('pointerout', onOut, passive);
      for (const type of LOST_ON) window.removeEventListener(type, onLost, passive);
    }
    const signOff = onAgentHeld(() => { if (!isConfirmPage()) setCover('session'); });
    check();
    return () => { stop(); signOff(); };
  }, []);

  const done = useCallback((r: AddressResult) => {
    setCover(null);
    // the requests that waited go on (or take the person to the login); nobody waited: only this page has to know
    if (!agentProofDone(r) && r === 'ended') window.location.assign(`/login?${new URLSearchParams({ from: window.location.pathname + window.location.search, reason: 'expired' })}`);
  }, []);

  if (!cover) return null;
  return (
    <div data-agent-cover ref={box} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="agent-cover-title" className="fixed inset-0 z-[200] m-0! flex items-center justify-center overflow-y-auto bg-side p-4 focus:outline-hidden">
      <div className="w-full max-w-sm rounded-xl border border-line bg-panel p-6">
        <h2 id="agent-cover-title" className="mb-3 text-base font-semibold text-ink">AIによる操作は利用できません</h2>
        {cover === 'session'
          ? <AddressCheck onDone={done} />
          : <p className="text-sm text-ink-2">AIや自動操作のツールが、このブラウザを動かしています。AIの操作ではログインできません。AIを止めると、元の画面に戻ります。</p>}
      </div>
    </div>
  );
}
