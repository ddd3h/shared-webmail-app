'use client';
import type { ReactNode } from 'react';
import { useSelectedLayoutSegment } from 'next/navigation';

// Mail and the calendar draw up to the edges of the window; every other screen has the same margins and the same widest width.
const EDGE_TO_EDGE = ['threads', 'calendar'];

// Everything beside the menu. It reads the address, so the layout puts it inside <Suspense> (docs/26_caching.md).
export default function Main({ children }: { children: ReactNode }) {
  const segment = useSelectedLayoutSegment();
  const wide = !!segment && EDGE_TO_EDGE.includes(segment);
  return (
    <div className="md:pl-14 lg:pl-54">
      <main className={wide ? 'pb-24 md:pb-0' : 'max-w-6xl px-4 pt-5 pb-28 sm:px-6 md:pb-12 lg:px-8'}>{children}</main>
    </div>
  );
}
