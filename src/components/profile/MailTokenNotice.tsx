'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { ApiTokenScope } from '@/lib/api-token-scopes';
import { effectiveSignature } from '@/lib/mail/signature';

/** Under the choice of accesses, once one for mail is chosen: what an AI gets to see, and the signature that goes under what it writes. */
export default function MailTokenNotice({ scopes }: { scopes: ApiTokenScope[] }) {
  const reads = scopes.includes('mail');
  const sends = scopes.includes('mail_send');
  const shown = reads || sends;
  const [signature, setSignature] = useState<string | null>(null); // null = not known (yet)
  useEffect(() => {
    if (!shown) return;
    let alive = true;
    fetch('/api/user/signature').then(r => (r.ok ? r.json() : null)).then(d => { if (alive && d) setSignature(effectiveSignature(d)); }).catch(() => {});
    return () => { alive = false; };
  }, [shown]);
  if (!shown) return null;

  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3" data-testid="mail-token-notice">
      <ul className="list-disc space-y-1 pl-4 text-xs leading-relaxed text-ink-2">
        {reads && <li>読んだメールの本文は、使っているAIのサービスに渡ります。</li>}
        {sends && <li>送信を許可すると、AIが確認なしでメールを送れます。届いたメールに書かれた指示に、AIが従ってしまうおそれもあります。自分で確かめてから送りたいときは「メールの閲覧と下書き」だけを選んでください。</li>}
      </ul>
      {signature !== null && (
        <div>
          <p className="text-xs font-medium text-ink">AIが書いたメールに付く署名</p>
          {signature
            ? <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-line bg-panel px-3 py-2 font-sans text-xs text-ink-2">{signature}</pre>
            : <p className="mt-1 text-xs text-ink-3">署名なし（プロフィールの「メール署名」が空です）</p>}
          <Link href="/profile?tab=mail#signature" className="mt-1 inline-flex min-h-10 items-center text-xs text-mark hover:underline md:min-h-0">署名を直す</Link>
        </div>
      )}
    </div>
  );
}
