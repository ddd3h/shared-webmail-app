'use client';
import { useState } from 'react';

const initialOf = (name: string) => (name.trim() ? [...name.trim()][0].toUpperCase() : '?');

const TONE = { light: 'bg-soft text-ink-2', dark: 'bg-ink-2 text-white' };

// A person's profile picture (from Mattermost: lib/avatar.ts). Without `userId` it is the signed-in person's own. The initial is
// drawn underneath, so there is no empty circle while the picture loads, and it stays when the person has none. Decoration only:
// the name stands beside it, or is the label of what it is in.
export default function UserAvatar({ name, userId, hasPicture = true, tone = 'light', className = 'h-6 w-6 text-xs' }: {
  name: string;
  userId?: string;
  /** False when it is known that there is no picture: it is not asked for */
  hasPicture?: boolean;
  /** The circle behind the initial */
  tone?: keyof typeof TONE;
  className?: string;
}) {
  const src = userId ? `/api/users/${userId}/avatar` : '/api/user/avatar';
  const [failed, setFailed] = useState<string | null>(null); // the address, not a yes/no: another person in the same place gets a new try
  return (
    <span aria-hidden="true" className={`relative flex shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold leading-none ${TONE[tone]} ${className}`}>
      {initialOf(name)}
      {hasPicture && name && failed !== src && <img src={src} alt="" className="absolute inset-0 h-full w-full object-cover" onError={() => setFailed(src)} />}
    </span>
  );
}
