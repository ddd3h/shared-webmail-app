'use client';
import type { DraftStatus } from '@/hooks/useDraft';

export default function DraftStatusBar({ status, savedAt }: { status: DraftStatus; savedAt: Date | null }) {
  if (status === 'idle') return null;

  const time = savedAt ? savedAt.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : '';

  return (
    <span role="status" aria-live="polite" className="text-xs flex items-center gap-1 whitespace-nowrap">
      {status === 'dirty' && <span className="text-gray-500">未保存の変更あり</span>}
      {status === 'saving' && (
        <span className="text-gray-500 flex items-center gap-1">
          <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24" aria-hidden="true">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
          </svg>
          下書き保存中…
        </span>
      )}
      {status === 'saved' && (
        <span className="text-emerald-600 flex items-center gap-1">
          <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
          下書き保存済 {time}
        </span>
      )}
      {status === 'error' && (
        <span className="text-red-600">下書き保存失敗（自動で再試行します）</span>
      )}
    </span>
  );
}
