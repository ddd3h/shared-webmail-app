'use client';
import { useState } from 'react';
import { buildApiDocsMarkdown } from '@/lib/api-docs';

// Hands the API document to an AI: copy it as Markdown, or save it as a file. It never contains a token.
export default function ApiDocsActions() {
  const [copied, setCopied] = useState(false);
  const md = () => buildApiDocsMarkdown(window.location.origin);

  async function copy() {
    try { await navigator.clipboard.writeText(md()); setCopied(true); setTimeout(() => setCopied(false), 3000); } catch { /* clipboard refused: the file button still works */ }
  }

  function save() {
    const url = URL.createObjectURL(new Blob([md()], { type: 'text/markdown;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = 'api-docs.md'; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="card space-y-2 p-4">
      <p className="text-sm font-medium text-gray-900">AIに渡す</p>
      <p className="text-xs text-gray-600">
        このページの内容を Markdown にして、Claude などの会話や指示書（<code>CLAUDE.md</code> など）に貼れます。トークンは含まれません。トークンは環境変数などで別に渡し、会話には貼らないでください。
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={copy} className="btn btn-primary btn-sm">{copied ? 'コピーしました' : 'AI 用にコピー'}</button>
        <button type="button" onClick={save} className="btn btn-secondary btn-sm">Markdown で保存</button>
      </div>
    </div>
  );
}
