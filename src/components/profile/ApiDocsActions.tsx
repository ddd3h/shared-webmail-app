'use client';
import { useState } from 'react';
import { buildApiDocsMarkdown } from '@/lib/api-docs';

// Hands the API document to an AI: copy it as Markdown, or save it as a file. It never contains a token.
export default function ApiDocsActions() {
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const md = () => buildApiDocsMarkdown(window.location.origin);

  async function copy() {
    setMsg(null);
    try {
      await navigator.clipboard.writeText(md());
      setCopied(true); setMsg({ type: 'success', text: 'Markdown をコピーしました' });
      setTimeout(() => setCopied(false), 3000);
    } catch {
      setMsg({ type: 'error', text: 'クリップボードにコピーできませんでした。「Markdown で保存」をお使いください。' });
    }
  }

  function save() {
    setMsg(null);
    try {
      const url = URL.createObjectURL(new Blob([md()], { type: 'text/markdown;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = 'api-docs.md';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setMsg({ type: 'success', text: 'api-docs.md を保存しました' });
    } catch {
      setMsg({ type: 'error', text: 'ファイルを保存できませんでした。もう一度お試しください。' });
    }
  }

  return (
    <div className="card space-y-2 rounded-2xl p-5">
      <p className="text-sm font-medium text-gray-900">AIに渡す</p>
      <p className="text-xs leading-relaxed text-gray-600">
        このページの内容を Markdown にして、Claude などの会話や指示書（<code>CLAUDE.md</code> など）に貼れます。トークンは含まれません。トークンは環境変数などで別に渡し、会話には貼らないでください。
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={copy} className="btn btn-primary btn-sm max-md:min-h-10 max-md:h-10">{copied ? 'コピーしました' : 'AI 用にコピー'}</button>
        <button type="button" onClick={save} className="btn btn-secondary btn-sm max-md:min-h-10 max-md:h-10">Markdown で保存</button>
        <span role="status" aria-live="polite" className={`text-xs ${msg ? (msg.type === 'success' ? 'text-emerald-700' : 'text-red-600') : 'sr-only'}`}>{msg?.text ?? ''}</span>
      </div>
    </div>
  );
}
