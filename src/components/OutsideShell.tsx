import type { ReactNode } from 'react';

// The frame of every page that is opened without the menu: login, password reset, links from a mail or Mattermost.
// One narrow column; on a phone it fills the screen, on a wide screen it is a sheet with a line around it.
// `nameIsHeading`: the name of the app is the h1 (login); elsewhere the page brings its own.
export default function OutsideShell({ children, nameIsHeading = false }: { children: ReactNode; nameIsHeading?: boolean }) {
  const Name = nameIsHeading ? 'h1' : 'p';
  return (
    <div className="flex min-h-dvh justify-center bg-panel sm:items-center sm:bg-side sm:p-6">
      <div className="w-full max-w-md bg-panel px-5 pb-10 pt-12 sm:max-w-[25rem] sm:rounded-xl sm:border sm:border-line sm:p-8">
        <div className="mb-8 flex items-center gap-2.5">
          <span aria-hidden className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-sm font-bold text-white">M</span>
          <Name className="text-[0.9375rem] font-bold text-ink">共有メールワークスペース</Name>
        </div>
        {children}
      </div>
    </div>
  );
}
