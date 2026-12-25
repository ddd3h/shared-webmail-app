// A session in which an AI agent was found operating the browser is held, like one whose address changed: nothing is answered (API: 403
// `agent_detected`, pages: /confirm-address) until the person has stopped the agent and proved that it is them (the passkey, or the password
// and the code: api/auth/confirm-address). The page finds the agent (components/AgentGuard.tsx, lib/agent-signals.ts) and reports it here.
//
// The address is never blocked: it is the person's own, often the whole office's.
//
// This stops agents that work in the page as it is. Somebody who controls the browser can take the check out of the page; that cannot be seen from here.
import { botBlockForcedOff } from '@/lib/bot-guard';
import { prisma } from '@/lib/db';
import type { AgentSign } from '@/lib/agent-signals';
import type { SecurityPolicy } from '@/lib/security-settings';

/** The admin's switch; BOT_BLOCK=off in the environment turns this off as well (the way out when it goes wrong for everyone at once). */
export const agentsAreStopped = (policy: Pick<SecurityPolicy, 'blockAgents'>) => policy.blockAgents && !botBlockForcedOff();

/** After a proof, the way the pointer moves does not hold the session again for this long: a person whose mouse looks like an agent's (a remote
 *  desktop, for one) is asked now and then, not all day. The certain signs hold it again at once. */
export const POINTER_GRACE_MS = 30 * 60_000;

export const holdsAgain = (sign: AgentSign, clearedAt: Date | null, now = Date.now()) =>
  sign !== 'pointer' || !clearedAt || now - clearedAt.getTime() > POINTER_GRACE_MS;

/** Holds the session. False when it was held already (or is gone): only the first report is worth a record. */
export async function holdForAgent(sessionId: string): Promise<boolean> {
  return (await prisma.sessions.updateMany({ where: { id: sessionId, agent_held_at: null }, data: { agent_held_at: new Date() } })).count > 0;
}
