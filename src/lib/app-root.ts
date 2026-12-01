import path from 'path';

// The project root: .env, storage/, public/ and the full node_modules live here.
// Next.js standalone's server.js calls process.chdir(__dirname) at startup, so process.cwd() is the build folder
// (releases/<sha> behind the `current` link in production, or .next/standalone) instead of the project root.
// Production sets APP_ROOT in .env, which node --env-file-if-exists loads before that chdir.
export function resolveAppRoot(env: string | undefined, cwd: string): string {
  if (env && env.trim()) return path.resolve(env);
  const standalone = path.join('.next', 'standalone');
  return cwd.endsWith(standalone) ? path.resolve(cwd, '..', '..') : cwd;
}

export const APP_ROOT = resolveAppRoot(process.env.APP_ROOT, process.cwd());
