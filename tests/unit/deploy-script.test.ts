// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// scripts/deploy.sh を一時フォルダで動かす。git / npx / npm / pm2 / curl / sleep は PATH の先頭に置いた偽物で、呼ばれた引数を calls.log に残す。
const SCRIPT = path.resolve(__dirname, '../../scripts/deploy.sh');
const SHA = 'a'.repeat(40);
let dir: string;
let bin: string;
let log: string;

const stub = (name: string, body: string) => {
  const p = path.join(bin, name);
  fs.writeFileSync(p, `#!/usr/bin/env bash\necho "${name} $*" >> "${log}"\n${body}\n`);
  fs.chmodSync(p, 0o755);
};
const jlist = (execPath: string) => JSON.stringify([{ name: 'shared-webmail-app', pm2_env: { pm_exec_path: execPath } }]);
const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '');
const link = () => fs.readlinkSync(path.join(dir, 'current'));

function release(name: string, marker = name) {
  const d = path.join(dir, 'releases', name);
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'server.js'), `// ${marker}\n`);
  return d;
}
function tarball(sha: string, marker: string) {
  const src = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-'));
  fs.writeFileSync(path.join(src, 'server.js'), `// ${marker}\n`);
  fs.mkdirSync(path.join(src, '.next'));
  fs.writeFileSync(path.join(src, '.next', 'BUILD_ID'), 'B1');
  fs.mkdirSync(path.join(src, 'public'));
  fs.writeFileSync(path.join(src, 'public', 'icon-192.png'), 'git-icon');
  fs.writeFileSync(path.join(src, 'public', 'sw.js'), 'new-sw');
  execFileSync('tar', ['-czf', path.join(dir, 'releases', `.incoming-${sha}.tar.gz`), '-C', src, '.']);
  fs.rmSync(src, { recursive: true, force: true });
}
function run(args: string[], env: Record<string, string> = {}) {
  return spawnSync('bash', [path.join(dir, 'scripts', 'deploy.sh'), ...args], {
    cwd: dir, encoding: 'utf8',
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, STUB_PM2_JLIST: jlist(`${dir}/current/server.js`), ...env },
  });
}

beforeEach(() => {
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'deploy-')));
  bin = path.join(dir, '.stubs');
  log = path.join(dir, 'calls.log');
  fs.mkdirSync(bin);
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.copyFileSync(SCRIPT, path.join(dir, 'scripts', 'deploy.sh'));
  fs.writeFileSync(path.join(dir, '.env'), 'X=1\n');
  fs.writeFileSync(path.join(dir, 'package-lock.json'), '{}');
  fs.mkdirSync(path.join(dir, 'node_modules'));
  const stamp = path.join(dir, 'node_modules', '.install_stamp');
  fs.writeFileSync(stamp, '');
  const later = new Date(Date.now() + 60_000);
  fs.utimesSync(stamp, later, later);
  fs.mkdirSync(path.join(dir, 'public'));
  fs.writeFileSync(path.join(dir, 'public', 'icon-192.png'), 'admin-icon');
  fs.mkdirSync(path.join(dir, 'releases'));
  stub('git', `[[ "$1" == rev-parse ]] && echo "\${STUB_HEAD:-${SHA}}"; exit 0`);
  stub('npx', `[[ "$*" == *"migrate deploy"* && -n "\${STUB_MIGRATE_FAIL:-}" ]] && exit 1; exit 0`);
  stub('npm', 'exit 0');
  stub('pm2', `[[ "$1" == jlist ]] && echo "\${STUB_PM2_JLIST}"; [[ "$1" == reload && -n "\${STUB_RELOAD_FAIL:-}" ]] && exit 1; exit 0`);
  stub('curl', `printf '%s' "\${STUB_HEALTH_BODY-{\\"ok\\":true,\\"build\\":\\"B1\\"}}"`);
  stub('sleep', 'exit 0');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('deploy.sh --release', () => {
  it('切り替え: 展開し、管理画面のアイコンを残し、current を付け替えて reload する', () => {
    release('old');
    fs.symlinkSync('releases/old', path.join(dir, 'current'));
    tarball(SHA, 'new');
    const r = run(['--release', SHA]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(link()).toBe(`releases/${SHA}`);
    expect(fs.readFileSync(path.join(dir, 'current', 'server.js'), 'utf8')).toContain('new');
    expect(fs.readFileSync(path.join(dir, 'current', 'public', 'icon-192.png'), 'utf8')).toBe('admin-icon');
    expect(fs.readFileSync(path.join(dir, 'current', 'public', 'sw.js'), 'utf8')).toBe('new-sw');
    expect(fs.existsSync(path.join(dir, 'releases', `.incoming-${SHA}.tar.gz`))).toBe(false);
    const c = calls();
    expect(c).toContain('npx prisma generate');
    expect(c).toContain('npx prisma migrate deploy');
    expect(c).toContain('pm2 reload ecosystem.config.cjs --update-env');
    expect(c).toContain('pm2 save');
    expect(c).not.toContain('pm2 delete');
    expect(c).not.toContain('npm run build');
    expect(c).not.toContain('npm ci');
  });

  it('pm2 が古い起動パス（.next/standalone）なら作り直す', () => {
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_PM2_JLIST: jlist(`${dir}/.next/standalone/server.js`) });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const c = calls();
    expect(c).toContain('pm2 delete shared-webmail-app');
    expect(c.indexOf('pm2 delete')).toBeLessThan(c.indexOf('pm2 start ecosystem.config.cjs'));
    expect(c).not.toContain('pm2 reload');
  });

  it('pm2 にまだアプリが無ければ start する', () => {
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_PM2_JLIST: '[]' });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(calls()).toContain('pm2 start ecosystem.config.cjs');
    expect(calls()).not.toContain('pm2 delete');
  });

  it('ヘルスチェックが通らなければ前の版に戻して失敗する', () => {
    release('old');
    fs.symlinkSync('releases/old', path.join(dir, 'current'));
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_HEALTH_BODY: '' });
    expect(r.status).not.toBe(0);
    expect(link()).toBe('releases/old');
    expect(calls().match(/pm2 reload/g)?.length).toBe(2);
    expect(calls()).not.toContain('pm2 save');
  });

  it('最初の1回で落ちたら .next/standalone に戻す', () => {
    fs.mkdirSync(path.join(dir, '.next', 'standalone'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.next', 'standalone', 'server.js'), '// before\n');
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_HEALTH_BODY: '', STUB_PM2_JLIST: jlist(`${dir}/.next/standalone/server.js`) });
    expect(r.status).not.toBe(0);
    expect(link()).toBe('.next/standalone');
  });

  it('マイグレーションが失敗したら切り替えない', () => {
    release('old');
    fs.symlinkSync('releases/old', path.join(dir, 'current'));
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_MIGRATE_FAIL: '1' });
    expect(r.status).not.toBe(0);
    expect(link()).toBe('releases/old');
    expect(calls()).not.toContain('pm2 reload');
  });

  it('作業ツリーの HEAD が違えば何もしない', () => {
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_HEAD: 'b'.repeat(40) });
    expect(r.status).not.toBe(0);
    expect(fs.existsSync(path.join(dir, 'releases', SHA))).toBe(false);
    expect(calls()).not.toContain('prisma');
  });

  it('sha の形が違えば止める', () => {
    const r = run(['--release', 'abc']);
    expect(r.status).not.toBe(0);
    expect(calls()).toBe('');
  });

  it('同じ sha の re-run: 動いている版を消さず、別の名前で展開する', () => {
    release(SHA, 'running');
    fs.symlinkSync(`releases/${SHA}`, path.join(dir, 'current'));
    tarball(SHA, 'again');
    const r = run(['--release', SHA]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(link()).not.toBe(`releases/${SHA}`);
    expect(link().startsWith(`releases/${SHA}-`)).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'current', 'server.js'), 'utf8')).toContain('again');
  });

  it('古い版は、動いている版を含めて3つ残す', () => {
    const base = Date.now() / 1000 - 1000;
    for (let i = 1; i <= 5; i++) {
      const d = release(`r${i}`);
      fs.utimesSync(d, base + i, base + i);
    }
    fs.symlinkSync('releases/r1', path.join(dir, 'current'));
    tarball(SHA, 'new');
    const r = run(['--release', SHA]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const left = fs.readdirSync(path.join(dir, 'releases')).filter(n => !n.startsWith('.')).sort();
    expect(left).toEqual([SHA, 'r4', 'r5'].sort());
  });

  it('package-lock.json が新しいときだけ npm ci する', () => {
    const old = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(dir, 'node_modules', '.install_stamp'), old, old);
    tarball(SHA, 'new');
    const r = run(['--release', SHA]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(calls()).toContain('npm ci');
  });

  it('pm2 reload が失敗しても、前の版に戻して失敗する', () => {
    release('old');
    fs.symlinkSync('releases/old', path.join(dir, 'current'));
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_RELOAD_FAIL: '1' });
    expect(r.status).not.toBe(0);
    expect(link()).toBe('releases/old');
    expect(calls()).not.toContain('pm2 save');
  });

  it('答えたのが前の版（BUILD_ID が違う）なら、前の版に戻して失敗する', () => {
    release('old');
    fs.symlinkSync('releases/old', path.join(dir, 'current'));
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_HEALTH_BODY: '{"ok":true,"build":"OLD"}' });
    expect(r.status).not.toBe(0);
    expect(link()).toBe('releases/old');
  });

  it('DB に繋がらない（ok が true でない）なら、前の版に戻して失敗する', () => {
    release('old');
    fs.symlinkSync('releases/old', path.join(dir, 'current'));
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_HEALTH_BODY: '{"ok":false,"build":"B1"}' });
    expect(r.status).not.toBe(0);
    expect(link()).toBe('releases/old');
  });

  it('失敗した版は消し、次の掃除で良い版が押し出されないようにする', () => {
    release('old');
    fs.symlinkSync('releases/old', path.join(dir, 'current'));
    tarball(SHA, 'new');
    const r = run(['--release', SHA], { STUB_HEALTH_BODY: '' });
    expect(r.status).not.toBe(0);
    expect(fs.existsSync(path.join(dir, 'releases', SHA))).toBe(false);
    expect(fs.existsSync(path.join(dir, 'releases', 'old'))).toBe(true);
  });

  it('同じ sha の re-run: current のリンクの末尾に / があっても、動いている版を消さない', () => {
    release(SHA, 'running');
    fs.writeFileSync(path.join(dir, 'releases', SHA, 'only-here'), 'x');
    fs.symlinkSync(`releases/${SHA}/`, path.join(dir, 'current'));
    tarball(SHA, 'again');
    const r = run(['--release', SHA]);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(fs.existsSync(path.join(dir, 'releases', SHA, 'only-here'))).toBe(true);
  });
});
