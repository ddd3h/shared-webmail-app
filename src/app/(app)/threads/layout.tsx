'use client';
import { Suspense, useRef, type ReactNode } from 'react';
import ThreadList from '@/components/threads/ThreadList';
import { MailListContext, type MailListApi } from '@/components/threads/mail-list-context';

// Mail: the list on the left, the open mail on the right. From the `split` width on (1200px) both are in view; on narrower screens
// /threads shows only the list and /threads/<id> only the mail. The list lives here and not in the page, so opening another
// mail leaves it as it is: the tab, the search, what is chosen and the scroll position.
export default function ThreadsLayout({ children }: { children: ReactNode }) {
  const list = useRef<MailListApi>(null);
  return (
    <MailListContext.Provider value={list}>
      <div className="split:flex split:items-start">
        <Suspense fallback={<div aria-hidden className="hidden h-dvh w-96 shrink-0 border-r border-line split:block" />}>
          <ThreadList api={list} />
        </Suspense>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </MailListContext.Provider>
  );
}
