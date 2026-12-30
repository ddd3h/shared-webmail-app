import http from 'http';
import type { AddressInfo } from 'net';
import { createRemoteJWKSet, jwtVerify, type JWTPayload } from 'jose';
import * as oidc from 'openid-client';
import { BASE_URL } from './constants';

type Login = { claims: Record<string, unknown>; userinfo: Record<string, unknown>; accessToken: string };

/**
 * An in-house app, as somebody would write it with an ordinary OpenID Connect library (openid-client). It knows only the address of the workspace, its
 * client_id and its secret.
 *   /login[?prompt=...]   sends the browser to the workspace
 *   /callback             finishes the login and shows who it is
 *   /logout-note          is told that a login is over (OIDC Back-Channel Logout), and checks that the note is real
 */
export async function startSsoApp() {
  let config: oidc.Configuration | null = null;
  let id = '';
  const flows = new Map<string, { verifier: string; nonce: string }>();
  const logins: Login[] = [];
  const notes: JWTPayload[] = [];
  let answerWith = 200; // what /logout-note says
  let lastCallback = '';

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url!, app.url);
    const page = (status: number, text: string) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' }); res.end(`<!doctype html><title>社内アプリ</title><p id="out">${text}</p>`); };
    try {
      if (url.pathname === '/login') {
        const verifier = oidc.randomPKCECodeVerifier(), state = oidc.randomState(), nonce = oidc.randomNonce();
        flows.set(state, { verifier, nonce });
        const to = oidc.buildAuthorizationUrl(config!, {
          redirect_uri: app.callback, scope: 'openid profile email departments', state, nonce,
          code_challenge: await oidc.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256', ...Object.fromEntries(url.searchParams),
        });
        res.writeHead(302, { location: to.href }); res.end();
        return;
      }
      if (url.pathname === '/callback') {
        lastCallback = url.href;
        if (url.searchParams.has('error')) return page(200, `error: ${url.searchParams.get('error')}`);
        const state = url.searchParams.get('state') ?? '';
        const flow = flows.get(state);
        const tokens = await oidc.authorizationCodeGrant(config!, url, { pkceCodeVerifier: flow?.verifier, expectedNonce: flow?.nonce, expectedState: state });
        const claims = tokens.claims()!;
        logins.push({ claims: { ...claims }, userinfo: { ...(await oidc.fetchUserInfo(config!, tokens.access_token, claims.sub)) }, accessToken: tokens.access_token });
        return page(200, `ようこそ ${claims.name}`);
      }
      if (url.pathname === '/logout-note' && req.method === 'POST') {
        let body = '';
        for await (const chunk of req) body += chunk;
        if (answerWith === 200) {
          const keys = createRemoteJWKSet(new URL(config!.serverMetadata().jwks_uri!));
          const { payload } = await jwtVerify(new URLSearchParams(body).get('logout_token')!, keys, { issuer: BASE_URL, audience: id, typ: 'logout+jwt' });
          notes.push(payload);
        }
        res.writeHead(answerWith); res.end();
        return;
      }
      page(404, 'not found');
    } catch (e) { page(500, `failed: ${e instanceof Error ? `${e.name} ${e.message}` : e}`); }
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const app = {
    url: base, callback: `${base}/callback`, logoutUri: `${base}/logout-note`, logins, notes,
    get lastCallback() { return lastCallback; },
    set logoutAnswer(status: number) { answerWith = status; },
    async configure(clientId: string, secret: string) {
      id = clientId;
      config = await oidc.discovery(new URL(BASE_URL), clientId, secret, undefined, { execute: [oidc.allowInsecureRequests] });
    },
    reset() { logins.length = 0; notes.length = 0; answerWith = 200; },
    stop: () => new Promise<void>(r => { server.closeAllConnections(); server.close(() => r()); }),
  };
  return app;
}
export type SsoApp = Awaited<ReturnType<typeof startSsoApp>>;
