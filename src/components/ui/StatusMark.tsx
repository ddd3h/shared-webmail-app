// How far along something is, by shape as well as by color: a ring (nobody has started), a half-filled ring (under way), a check (done).
// 'no' (refused) and 'off' (no longer counts) are both a cross; only 'no' is red.
// 'none' (not yet, and nothing wrong with that) is a gray ring.
export type Progress = 'open' | 'doing' | 'done' | 'no' | 'off' | 'none';

export const PROGRESS_TEXT: Record<Progress, string> = { open: 'text-alert', doing: 'text-wait', done: 'text-ok', no: 'text-alert', off: 'text-ink-3', none: 'text-ink-3' };
export const PROGRESS_CHIP: Record<Progress, string> = { open: 'bg-alert-soft text-alert', doing: 'bg-wait-soft text-wait', done: 'bg-ok-soft text-ok', no: 'bg-alert-soft text-alert', off: 'bg-soft text-ink-2', none: 'bg-soft text-ink-2' };

export function StatusIcon({ progress, className = 'h-3.5 w-3.5' }: { progress: Progress; className?: string }) {
  return (
    <svg viewBox="0 0 14 14" fill="none" aria-hidden="true" className={`shrink-0 ${className}`}>
      {progress === 'done' ? (
        <>
          <circle cx="7" cy="7" r="6" fill="currentColor" />
          <path d="M4.3 7.2l1.9 1.8 3.5-3.8" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <circle cx="7" cy="7" r="5.2" stroke="currentColor" strokeWidth="1.7" />
          {progress === 'doing' && <path d="M7 3.5a3.5 3.5 0 010 7z" fill="currentColor" />}
          {(progress === 'off' || progress === 'no') && <path d="M4.8 4.8l4.4 4.4M9.2 4.8l-4.4 4.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />}
        </>
      )}
    </svg>
  );
}

export default function StatusMark({ progress, label, chip = false, className = '' }: { progress: Progress; label: string; chip?: boolean; className?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold ${chip ? `rounded-full px-2 py-0.5 ${PROGRESS_CHIP[progress]}` : PROGRESS_TEXT[progress]} ${className}`}>
      <StatusIcon progress={progress} />{label}
    </span>
  );
}
