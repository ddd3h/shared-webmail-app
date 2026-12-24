'use client';

import { useState } from 'react';

function initialOf(name: string | null, email: string | null): string {
  const n = (name || '').trim();
  if (n) return n[0].toUpperCase();
  const e = (email || '').trim();
  if (e) return e[0].toUpperCase();
  return '?';
}

type Props = {
  email: string | null;
  name?: string | null;
  size?: number; // px
  className?: string;
};

// 送信者アイコン: BIMI/企業favicon/Gravatar があれば画像、なければイニシャル
export default function SenderAvatar({ email, name, size = 32, className = '' }: Props) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  const showImg = !!email && !failed;

  return (
    <div
      className={`relative shrink-0 rounded-full overflow-hidden flex items-center justify-center select-none ${loaded ? 'bg-white ring-1 ring-line' : 'bg-soft text-ink-2'} ${className}`}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      {!loaded && (
        <span className="font-semibold" style={{ fontSize: size * 0.44 }}>
          {initialOf(name ?? null, email)}
        </span>
      )}
      {showImg && (
        <img
          src={`/api/sender-icon?email=${encodeURIComponent(email)}`}
          alt=""
          loading="lazy"
          className={`absolute inset-0 w-full h-full object-contain ${loaded ? 'opacity-100' : 'opacity-0'}`}
          onLoad={() => setLoaded(true)}
          onError={() => setFailed(true)}
        />
      )}
    </div>
  );
}
