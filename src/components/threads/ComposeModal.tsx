'use client';
import ComposeForm, { type SendPayload } from '@/components/ComposeForm';

// 「新規」: a new mail, or a draft opened again. ComposeForm draws its own window (backdrop, header, minimize).
export default function ComposeModal({
  onClose,
  onSent,
  initialDraftId,
  initialTo,
  initialSubject,
}: {
  onClose: () => void;
  onSent: () => void;
  initialDraftId?: string;
  initialTo?: string[];
  initialSubject?: string;
}) {
  async function handleSend(payload: SendPayload): Promise<string | null> {
    const fd = new FormData();
    fd.append('mailbox_id', payload.mailboxId);
    fd.append('to', JSON.stringify(payload.to));
    if (payload.cc.length) fd.append('cc', JSON.stringify(payload.cc));
    if (payload.bcc.length) fd.append('bcc', JSON.stringify(payload.bcc));
    fd.append('subject', payload.subject);
    fd.append('html', payload.html);
    fd.append('text', payload.text);
    payload.draftAttachmentIds.forEach(id => fd.append('draft_attachment_id', id));
    const res = await fetch('/api/messages/compose', { method: 'POST', body: fd });
    if (res.ok) { onSent(); return null; }  // ComposeForm calls onCancel (=onClose) after contact prompt
    const d = await res.json().catch(() => ({}));
    return d.error || '送信に失敗しました';
  }

  async function handleSchedule(payload: SendPayload, scheduledAt: Date): Promise<string | null> {
    const fd = new FormData();
    fd.append('mode', 'compose');
    fd.append('mailboxId', payload.mailboxId);
    fd.append('to', JSON.stringify(payload.to));
    if (payload.cc.length) fd.append('cc', JSON.stringify(payload.cc));
    if (payload.bcc.length) fd.append('bcc', JSON.stringify(payload.bcc));
    fd.append('subject', payload.subject);
    fd.append('html', payload.html);
    fd.append('text', payload.text);
    fd.append('scheduledAt', scheduledAt.toISOString());
    payload.draftAttachmentIds.forEach(id => fd.append('draft_attachment_id', id));
    const res = await fetch('/api/scheduled-sends', { method: 'POST', body: fd });
    if (res.ok) return null;  // ComposeForm calls onCancel (=onClose) itself
    const d = await res.json().catch(() => ({}));
    return d.error || '予約に失敗しました';
  }

  return (
    <ComposeForm
      mode="compose"
      draftId={initialDraftId}
      initialTo={initialTo}
      initialSubject={initialSubject}
      onSend={handleSend}
      onSchedule={handleSchedule}
      onCancel={onClose}
    />
  );
}
