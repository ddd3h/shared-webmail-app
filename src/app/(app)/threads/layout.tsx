'use client';
import { Suspense, useRef, type ReactNode } from 'react';
import ThreadList from '@/components/threads/ThreadList';
import { MailListContext, type MailListApi } from '@/components/threads/mail-list-context';

// Mail: /threads is the list, in the whole window. /threads/<id> is that mail: from the `split` width on (1200px) the list stays in
// view, narrower, on its left; on narrower screens only the mail is shown. The list lives here and not in the page, so opening another
// mail leaves it as it is: the tab, the search, what is chosen and the scroll position.
export default function ThreadsLayout({ children }: { children: ReactNode }) {
  const list = useRef<MailListApi>(null);
  return (
    <MailListContext.Provider value={list}>
      <div className="split:flex split:items-start">
        <Suspense fallback={<div aria-hidden className="hidden h-dvh w-96 shrink-0 split:block" />}>
          <ThreadList api={list} />
        </Suspense>
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </MailListContext.Provider>
  );
}
