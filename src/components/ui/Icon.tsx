import { iconPath, type IconName } from './icons';

/** A line icon: one of our own by `name`, or any 24x24 path by `d`. It is decoration; the button around it carries the name. */
export default function Icon({ name, d, className = 'h-5 w-5', strokeWidth = 1.6 }: { className?: string; strokeWidth?: number } & ({ name: IconName; d?: never } | { d: string; name?: never })) {
  return (
    <svg className={`${className} shrink-0`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={strokeWidth} d={name ? iconPath(name) : d} />
    </svg>
  );
}
