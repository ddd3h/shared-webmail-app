'use client';
import Link from 'next/link';
import { Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import OutsideShell from '@/components/OutsideShell';
import Icon from '@/components/ui/Icon';

function InvalidLinkContent() {
  const searchParams = useSearchParams();
  const reason = searchParams.get('reason');

  const messages: Record<string, { title: string; detail: string }> = {
    expired: {
      title: '有効期限切れ',
      detail: 'このリンクはセキュリティ保護のため有効期限が切れています。再度リクエストを行ってください。'
    },
    used: {
      title: '使用済みリンク',
      detail: 'このリンクは既に一度使用されているか、処理が完了しています。'
    },
    invalid: {
      title: '無効なリンク',
      detail: 'リンクが正しくないか、既に削除されています。'
    },
    default: {
      title: 'アクセスできません',
      detail: 'このリンクは無効または期限切れです。'
    }
  };

  const content = messages[reason || 'default'] || messages.default;

  return (
    <div className="tab-fade">
      <Icon name="warning" className="mb-3 h-7 w-7 text-alert" />
      <h1 className="text-xl font-bold text-ink">{content.title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-2">{content.detail}</p>
      <button onClick={() => window.close()} className="btn btn-primary mt-6 min-h-11 w-full">この画面を閉じる</button>
    </div>
  );
}

export default function InvalidLinkPage() {
  return (
    <OutsideShell>
      <Suspense fallback={<div className="text-sm text-ink-3">読み込み中…</div>}>
        <InvalidLinkContent />
      </Suspense>
    </OutsideShell>
  );
}
