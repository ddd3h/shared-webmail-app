// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let root: string;
let elsewhere: string;
const prevRoot = process.env.APP_ROOT;
const prevCwd = process.cwd();

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'approot-'));
  elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'cwd-'));
  fs.writeFileSync(path.join(root, '.env'), 'A="1"\nNEXT_PUBLIC_APP_URL="https://old.example"\n');
  process.env.APP_ROOT = root;
  process.chdir(elsewhere); // standalone の server.js は cwd を自分のフォルダに変える
  vi.resetModules();
});
afterEach(() => {
  process.chdir(prevCwd);
  if (prevRoot === undefined) delete process.env.APP_ROOT; else process.env.APP_ROOT = prevRoot;
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(elsewhere, { recursive: true, force: true });
});

describe('writeEnvValues', () => {
  it('cwd ではなく APP_ROOT の .env を書き換える', async () => {
    const { writeEnvValues } = await import('@/lib/env-file');
    writeEnvValues({ NEXT_PUBLIC_APP_URL: 'https://new.example', B: 'x' });
    const text = fs.readFileSync(path.join(root, '.env'), 'utf8');
    expect(text).toContain('NEXT_PUBLIC_APP_URL="https://new.example"');
    expect(text).toContain('A="1"');
    expect(text).toContain('B="x"');
    expect(fs.existsSync(path.join(elsewhere, '.env'))).toBe(false);
  });
});
