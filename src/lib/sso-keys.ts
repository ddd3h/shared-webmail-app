// The keys that sign the SSO tokens (RS256). Made on first use; the private half is stored encrypted, like the mailbox passwords.
import { exportJWK, generateKeyPair, importJWK, SignJWT, type JWK, type JWTPayload } from 'jose';
import { prisma } from '@/lib/db';
import { decrypt, encrypt } from '@/lib/crypto';
import { ssoIssuer } from '@/lib/sso';

const ALG = 'RS256';
/** A key that no longer signs stays published this long, so that tokens signed just before can still be checked. */
const KEEP_RETIRED_MS = 24 * 60 * 60 * 1000;

async function createKey() {
  const { publicKey, privateKey } = await generateKeyPair(ALG, { modulusLength: 2048, extractable: true });
  const id = crypto.randomUUID();
  const pub = { ...(await exportJWK(publicKey)), kid: id, alg: ALG, use: 'sig' };
  return prisma.sso_keys.create({ data: { id, private_enc: await encrypt(JSON.stringify(await exportJWK(privateKey))), public_jwk: JSON.stringify(pub) } });
}

async function signingKey() {
  return (await prisma.sso_keys.findFirst({ where: { retired_at: null }, orderBy: [{ created_at: 'desc' }, { id: 'asc' }] })) ?? createKey();
}

export async function publicKeys(now = new Date()): Promise<JWK[]> {
  await signingKey(); // the very first caller makes the key
  const rows = await prisma.sso_keys.findMany({
    where: { OR: [{ retired_at: null }, { retired_at: { gt: new Date(now.getTime() - KEEP_RETIRED_MS) } }] }, orderBy: { created_at: 'desc' },
  });
  return rows.map(r => JSON.parse(r.public_jwk));
}

/** A new key signs from now on. */
export async function rotateKeys(): Promise<string> {
  const made = await createKey();
  await prisma.sso_keys.updateMany({ where: { id: { not: made.id }, retired_at: null }, data: { retired_at: new Date() } });
  return made.id;
}

export async function signToken(payload: JWTPayload, o: { audience: string; ttlSec: number; typ: 'JWT' | 'logout+jwt' }): Promise<string> {
  const key = await signingKey();
  return new SignJWT(payload)
    .setProtectedHeader({ alg: ALG, kid: key.id, typ: o.typ })
    .setIssuer(ssoIssuer()).setAudience(o.audience).setIssuedAt().setExpirationTime(`${o.ttlSec}s`)
    .sign(await importJWK(JSON.parse(await decrypt(key.private_enc)), ALG));
}
