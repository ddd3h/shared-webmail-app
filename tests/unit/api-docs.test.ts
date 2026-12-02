// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { API_DOC_ENDPOINTS, API_DOC_ERRORS } from '@/lib/api-docs';
import { API_TOKEN_KIND_LIST } from '@/lib/api-token-kinds';

const ROOT = path.join(process.cwd(), 'src/app/api/token');
const routeFile = (kind: string, p: string) => path.join(ROOT, kind, ...p.split('/').filter(Boolean).map(s => (s.startsWith(':') ? `[${s.slice(1)}]` : s)), 'route.ts');

describe('API document data', () => {
  it('every kind of token has endpoints documented', () => {
    for (const k of API_TOKEN_KIND_LIST) expect(API_DOC_ENDPOINTS[k.kind].length, k.kind).toBeGreaterThan(0);
  });

  it('every documented endpoint is a real route that exports its method', () => {
    for (const k of API_TOKEN_KIND_LIST) {
      for (const e of API_DOC_ENDPOINTS[k.kind]) {
        const f = routeFile(k.kind, e.path);
        expect(fs.existsSync(f), `${e.method} ${e.path}: ${f}`).toBe(true);
        expect(fs.readFileSync(f, 'utf8'), `${e.method} ${e.path}`).toMatch(new RegExp(`export async function ${e.method}\\b`));
      }
    }
  });

  it('every route of a kind is documented (a new route cannot be forgotten)', () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(x => (x.isDirectory() ? walk(path.join(d, x.name)) : x.name === 'route.ts' ? [path.join(d, x.name)] : []));
    for (const k of API_TOKEN_KIND_LIST) {
      const real = walk(path.join(ROOT, k.kind)).flatMap(f => {
        const methods = [...fs.readFileSync(f, 'utf8').matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)\b/g)].map(m => m[1]);
        const rel = path.relative(path.join(ROOT, k.kind), path.dirname(f)).split(path.sep).filter(Boolean).map(s => s.replace(/^\[(.+)\]$/, ':$1')).join('/');
        return methods.map(m => `${m} ${rel ? '/' + rel : ''}`);
      }).sort();
      const documented = API_DOC_ENDPOINTS[k.kind].map(e => `${e.method} ${e.path}`).sort();
      expect(documented).toEqual(real);
    }
  });

  it('error rows have a status and a meaning', () => {
    for (const r of API_DOC_ERRORS) { expect(r.status).toBeGreaterThanOrEqual(400); expect(r.meaning.length).toBeGreaterThan(0); }
  });
});
