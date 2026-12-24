'use client';

import dynamic from 'next/dynamic';
import OutsideShell from '@/components/OutsideShell';

const LoginForm = dynamic(() => import('./LoginForm'), { ssr: false });

export default function LoginPage() {
  return <OutsideShell nameIsHeading><LoginForm /></OutsideShell>;
}
