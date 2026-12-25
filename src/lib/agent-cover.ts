// Between the requests that were refused because an AI agent operates the browser (components/SessionGuard.tsx) and the screen that asks the
// person to stop it (components/AgentGuard.tsx): the requests wait here for the proof, however many there are.
export type AgentProof = 'ok' | 'ended';

const waiting: ((r: AgentProof) => void)[] = [];
let show: (() => void) | null = null;

/** The screen signs up here. Returns how to sign off. */
export function onAgentHeld(fn: () => void): () => void {
  show = fn;
  if (waiting.length > 0) fn();
  return () => { if (show === fn) show = null; };
}

/** Shows the screen and waits for the person: 'ok' (proved, go on) or 'ended' (the session is over). */
export const waitForAgentProof = () => new Promise<AgentProof>(resolve => { waiting.push(resolve); show?.(); });

/** The answer for everyone who waits. False when nobody did. */
export function agentProofDone(r: AgentProof): boolean {
  const all = waiting.splice(0);
  all.forEach(w => w(r));
  return all.length > 0;
}
