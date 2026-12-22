'use client';
import { useRef, useState } from 'react';
import { useFocusTrap, useModalLayer } from '@/components/Modal';

type Props = {
  initialValue?: string; // datetime-local string ("YYYY-MM-DDTHH:mm")
  initialError?: string;
  onConfirm: (value: string) => void;
  onClear?: () => void;
  onClose: () => void;
};

function pad(n: number) {
  return String(n).padStart(2, '0');
}

function toLocalInput(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function splitValue(v: string): [string, string] {
  const [date, time] = v.split('T');
  return [date || '', time || ''];
}

const QUICK_OPTIONS: { label: string; get: () => Date }[] = [
  { label: '1時間後', get: () => new Date(Date.now() + 60 * 60 * 1000) },
  { label: '3時間後', get: () => new Date(Date.now() + 3 * 60 * 60 * 1000) },
  {
    label: '今夜 19:00',
    get: () => {
      const d = new Date();
      d.setHours(19, 0, 0, 0);
      if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
      return d;
    },
  },
  {
    label: '明日 9:00',
    get: () => {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
      return d;
    },
  },
  {
    label: '明日 18:00',
    get: () => {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      d.setHours(18, 0, 0, 0);
      return d;
    },
  },
  {
    label: '来週月曜 9:00',
    get: () => {
      const d = new Date();
      const add = ((8 - d.getDay()) % 7) || 7;
      d.setDate(d.getDate() + add);
      d.setHours(9, 0, 0, 0);
      return d;
    },
  },
];

export default function ScheduleSendModal({ initialValue, initialError, onConfirm, onClear, onClose }: Props) {
  const [value, setValue] = useState(initialValue || '');
  const [error, setError] = useState(initialError || '');
  const [date, time] = splitValue(value);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Shared modal layer: Escape closes only the top-most dialog and the page behind stays still.
  useModalLayer(true, onClose);
  useFocusTrap(dialogRef, true);

  function setDate(d: string) {
    setValue(`${d}T${time || '09:00'}`);
    setError('');
  }
  function setTime(t: string) {
    setValue(`${date || toLocalInput(new Date()).split('T')[0]}T${t}`);
    setError('');
  }
  function applyQuick(get: () => Date) {
    setValue(toLocalInput(get()));
    setError('');
  }

  function confirm() {
    if (!value) { setError('日時を選択してください'); return; }
    const when = new Date(value);
    if (Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
      setError('未来の日時を指定してください');
      return;
    }
    onConfirm(value);
  }

  const minDate = toLocalInput(new Date()).split('T')[0];

  return (
    <div className="fixed inset-0 z-300 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs" onClick={onClose}>
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="schedule-send-title"
        className="relative bg-white rounded-2xl shadow-2xl w-full max-w-sm overflow-hidden focus:outline-hidden"
        onClick={e => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between pl-5 pr-3 py-3 bg-linear-to-r from-blue-600 to-indigo-600">
          <div className="flex items-center gap-2 text-white">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <h2 id="schedule-send-title" className="font-semibold text-sm">送信日時を指定</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-white/80 hover:text-white hover:bg-white/10 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-white"
          >
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Quick picks */}
          <div>
            <p className="text-xs font-medium text-gray-500 mb-2">よく使う日時</p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_OPTIONS.map(opt => (
                <button
                  key={opt.label}
                  type="button"
                  onClick={() => applyQuick(opt.get)}
                  className="min-h-10 sm:min-h-0 px-3 py-2 sm:px-2.5 sm:py-1.5 rounded-full text-xs font-medium bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1"
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Date / time pickers */}
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0">
              <label htmlFor="schedule-send-date" className="block text-xs font-medium text-gray-500 mb-1">日付</label>
              <input
                id="schedule-send-date"
                type="date"
                value={date}
                min={minDate}
                onChange={e => setDate(e.target.value)}
                className="w-full min-h-10 min-w-0 sm:min-h-0 rounded-lg border border-gray-300 bg-white px-3 py-2 text-base sm:text-sm text-gray-900 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
            <div className="min-w-0">
              <label htmlFor="schedule-send-time" className="block text-xs font-medium text-gray-500 mb-1">時刻</label>
              <input
                id="schedule-send-time"
                type="time"
                value={time}
                onChange={e => setTime(e.target.value)}
                className="w-full min-h-10 min-w-0 sm:min-h-0 rounded-lg border border-gray-300 bg-white px-3 py-2 text-base sm:text-sm text-gray-900 focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
              />
            </div>
          </div>

          {value && !error && (
            <p aria-live="polite" className="text-sm text-center font-medium text-blue-700 bg-blue-50 rounded-lg py-2.5 px-2">
              {new Date(value).toLocaleString('ja-JP', {
                year: 'numeric', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit',
              })} に送信
            </p>
          )}
          {error && <p role="alert" className="text-xs text-red-600 text-center">{error}</p>}
        </div>

        {/* Footer */}
        <div className="flex flex-col gap-2 px-5 py-3 bg-gray-50 border-t border-gray-100">
          {onClear && (
            <button type="button" onClick={onClear} className="inline-flex items-center self-start min-h-10 sm:min-h-0 text-xs text-gray-600 hover:text-gray-800 px-2 py-1 -mx-2 rounded-md hover:bg-gray-100 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500">
              予約を解除
            </button>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-w-0 min-h-10 sm:min-h-0 px-3 py-2 text-xs text-gray-600 hover:text-gray-800 rounded-lg hover:bg-gray-100 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              キャンセル
            </button>
            <button type="button" onClick={confirm} className="flex-1 min-w-0 btn btn-primary btn-sm min-h-10 sm:min-h-0">
              設定する
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
