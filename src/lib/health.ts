import { isLoopback } from '@/lib/cidr';

/** The deploy script (scripts/deploy.sh) asks this after switching versions: is the new server up? */
export const HEALTH_PATH = '/api/health';

/** A health check from this machine itself (the app port listens on loopback only; through nginx the caller's real address
 *  is known, so an outside caller never matches). It skips the robot and sweep rules: the script calls it with curl, and
 *  a robot verdict would block 127.0.0.1. */
export const isLocalHealthCheck = (pathname: string, ip: string) => pathname === HEALTH_PATH && isLoopback(ip);
