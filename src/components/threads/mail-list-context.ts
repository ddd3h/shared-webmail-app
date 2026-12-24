import { createContext, type RefObject } from 'react';
import type { Thread } from './ThreadRow';

/** What the open mail can ask of the list beside it (src/app/(app)/threads/layout.tsx puts the two together). */
export type MailListApi = {
  /** The mail to open once this one is gone from the list: the one below it, or above it at the end of the list */
  next: (id: string) => string | null;
  /** Show a change at once, before the list has asked the server again. null: the mail is no longer in this list. */
  patch: (id: string, change: Partial<Thread> | null) => void;
  /** The mail was opened from a link, not from the list: show the list it belongs to */
  reveal: (view: 'personal' | 'team') => void;
};

export const MailListContext = createContext<RefObject<MailListApi | null>>({ current: null });

/** A window event: something done in the list changed the open mail (its state, its tier). The mail asks the server again. */
export const MAIL_CHANGED = 'mail:changed';
