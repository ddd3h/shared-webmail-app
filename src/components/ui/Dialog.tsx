'use client';
import type { ReactNode } from 'react';
import Modal from '@/components/Modal';

/** A question before something happens. `danger` is for what cannot be taken back. */
export function ConfirmDialog({ title, message, confirmLabel, tone = 'primary', onConfirm, onClose }: {
  title: string; message: ReactNode; confirmLabel: string; tone?: 'primary' | 'danger'; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Modal title={title} onClose={onClose} size="sm">
      <p className="whitespace-pre-line text-sm leading-relaxed text-ink-2">{message}</p>
      <div className="mt-5 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn btn-secondary max-md:min-h-10 max-md:flex-1">キャンセル</button>
        <button type="button" onClick={() => { onClose(); onConfirm(); }} className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'} max-md:min-h-10 max-md:flex-1`}>{confirmLabel}</button>
      </div>
    </Modal>
  );
}

/** Something to read, with one way out. */
export function AlertDialog({ title, message, onClose }: { title: string; message: ReactNode; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} size="sm">
      <p className="whitespace-pre-line text-sm leading-relaxed text-ink-2">{message}</p>
      <div className="mt-5 flex justify-end">
        <button type="button" onClick={onClose} className="btn btn-primary max-md:min-h-10 max-md:flex-1">閉じる</button>
      </div>
    </Modal>
  );
}
