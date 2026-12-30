'use client';
import { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import OutsideShell from '@/components/OutsideShell';
import Icon from '@/components/ui/Icon';

// Where a login to an in-house app ends when it cannot go on (docs/40). The words are fixed here; nothing from the address is shown.
const MESSAGES: Record<string, { title: string; detail: string }> = {
  not_allowed: { title: 'このアプリは利用できません', detail: 'このアカウントには、開こうとした社内アプリの利用が許可されていません。必要な場合は、システム管理者に依頼してください。' },
  invalid_client: { title: '登録されていないアプリです', detail: '開こうとした社内アプリは、登録されていないか、停止されています。システム管理者に連絡してください。' },
  invalid_redirect: { title: 'アプリの設定が正しくありません', detail: 'ログイン後に戻る先のURLが、登録された内容と一致しません。社内アプリの担当者かシステム管理者に連絡してください。' },
};

function SsoError() {
  const m = MESSAGES[useSearchParams().get('reason') ?? ''] ?? { title: 'ログインを続けられません', detail: '社内アプリをもう一度開いてください。' };
  return (
    <div>
      <Icon name="warning" className="mb-3 h-7 w-7 text-alert" />
      <h1 className="text-xl font-bold text-ink">{m.title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-2">{m.detail}</p>
      <Link href="/" className="btn btn-secondary mt-6 min-h-11 w-full">共有メールワークスペースを開く</Link>
    </div>
  );
}

export default function SsoErrorPage() {
  return (
    <OutsideShell>
      <Suspense fallback={<div className="text-sm text-ink-3">読み込み中…</div>}><SsoError /></Suspense>
    </OutsideShell>
  );
}
