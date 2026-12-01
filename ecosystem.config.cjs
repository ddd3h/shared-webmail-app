// pm2 process config — ONE process runs everything.
//
// The collab (y-websocket) server is started as a child process by the Next.js
// app via src/instrumentation.ts, so there is no separate pm2 entry for it.
//
// Usage (values come from ./.env, no manual env needed):
//   Production deploys come from GitHub Actions: it builds, sends releases/<sha>/ and runs
//   `bash scripts/deploy.sh --release <sha>`, which points ./current at the new build and reloads pm2.
//   By hand on the server (fallback): bash scripts/deploy.sh
//   pm2 save && pm2 startup       # survive reboots
//
// node_args loads ./.env at startup (Node >=20.12 --env-file-if-exists) so the
// app — and the collab child it spawns — get DATABASE_URL / SESSION_SECRET etc.
module.exports = {
  apps: [
    {
      name: 'shared-webmail-app',
      script: 'current/server.js',
      interpreter: 'node',
      node_args: '--env-file-if-exists=.env',
      cwd: __dirname,
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      env: {
        NODE_ENV: 'production',
        PORT: '3000',
        // loopback only: nginx is the sole entry. A public :3000 lets callers forge X-Forwarded-For (loopback spoof) and skip every IP limit.
        HOSTNAME: '127.0.0.1',
        // the project root (.env, storage/, public/, node_modules for collab). Set here so it never depends on .env:
        // without it the app would keep attachments inside releases/<sha>/, which the deploy later deletes.
        APP_ROOT: __dirname,
      },
    },
  ],
};
