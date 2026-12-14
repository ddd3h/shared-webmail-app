// @vitest-environment node
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { API_DOC_ENDPOINTS, API_DOC_ERRORS, buildApiDocsMarkdown } from '@/lib/api-docs';
import { API_TOKEN_SCOPE_LIST } from '@/lib/api-token-scopes';

const ROOT = path.join(process.cwd(), 'src/app/api/token');
const routeFile = (scope: string, p: string) => path.join(ROOT, scope, ...p.split('/').filter(Boolean).map(s => (s.startsWith(':') ? `[${s.slice(1)}]` : s)), 'route.ts');

describe('API document data', () => {
  it('every scope of token has endpoints documented', () => {
    for (const k of API_TOKEN_SCOPE_LIST) expect(API_DOC_ENDPOINTS[k.scope].length, k.scope).toBeGreaterThan(0);
  });

  it('every documented endpoint is a real route that exports its method', () => {
    for (const k of API_TOKEN_SCOPE_LIST) {
      for (const e of API_DOC_ENDPOINTS[k.scope]) {
        const f = routeFile(k.scope, e.path);
        expect(fs.existsSync(f), `${e.method} ${e.path}: ${f}`).toBe(true);
        expect(fs.readFileSync(f, 'utf8'), `${e.method} ${e.path}`).toMatch(new RegExp(`export async function ${e.method}\\b`));
      }
    }
  });

  it('every route of a scope is documented (a new route cannot be forgotten)', () => {
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(x => (x.isDirectory() ? walk(path.join(d, x.name)) : x.name === 'route.ts' ? [path.join(d, x.name)] : []));
    for (const k of API_TOKEN_SCOPE_LIST) {
      const real = walk(path.join(ROOT, k.scope)).flatMap(f => {
        const methods = [...fs.readFileSync(f, 'utf8').matchAll(/export async function (GET|POST|PATCH|PUT|DELETE)\b/g)].map(m => m[1]);
        const rel = path.relative(path.join(ROOT, k.scope), path.dirname(f)).split(path.sep).filter(Boolean).map(s => s.replace(/^\[(.+)\]$/, ':$1')).join('/');
        return methods.map(m => `${m} ${rel ? '/' + rel : ''}`);
      }).sort();
      const documented = API_DOC_ENDPOINTS[k.scope].map(e => `${e.method} ${e.path}`).sort();
      expect(documented).toEqual(real);
    }
  });

  it('error rows have a status and a meaning', () => {
    for (const r of API_DOC_ERRORS) { expect(r.status).toBeGreaterThanOrEqual(400); expect(r.meaning.length).toBeGreaterThan(0); }
  });
});

describe('buildApiDocsMarkdown (the document handed to an AI)', () => {
  const md = buildApiDocsMarkdown('https://mail.example.com/');
  it('has the site address (no double slash), every endpoint and every error', () => {
    expect(md).toContain('ベースURL: https://mail.example.com\n');
    expect(md).not.toContain('example.com//');
    for (const k of API_TOKEN_SCOPE_LIST) for (const e of API_DOC_ENDPOINTS[k.scope]) expect(md).toContain(`### ${e.method} /api/token/${k.scope}${e.path}`);
    for (const r of API_DOC_ERRORS) expect(md).toContain(`| ${r.status} | ${r.error} |`);
  });
  it('puts the address into the examples, and never holds a token', () => {
    expect(md).toContain('https://mail.example.com/api/token/expenses');
    expect(md).toContain('https://mail.example.com/api/token/trips');
    expect(md).not.toContain('$HOST');
    expect(md).toContain('$TOKEN');
    expect(md).not.toMatch(/swa_[A-Za-z0-9_-]{10,}/);
  });
});
