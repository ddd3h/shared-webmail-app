import { createRequire } from 'node:module';
import { describe, it, expect } from 'vitest';
import { isNewerVersion } from '@/lib/app-version';

const require = createRequire(import.meta.url);
const { parseGitDescribe, detectAppVersion } = require('../../scripts/lib/app-version.cjs') as {
  parseGitDescribe: (description: string) => string | null;
  detectAppVersion: (options?: { dir?: string; env?: NodeJS.ProcessEnv; run?: (cmd: string, args: string[], opts: object) => string }) => string | null;
};

describe('parseGitDescribe', () => {
  it('タグ vX.Y と、そこからのコミット数を vX.Y.Z にする', () => {
    expect(parseGitDescribe('v6.0-180-gaeeda78')).toBe('6.0.180');
    expect(parseGitDescribe('v5.0-0-gabc1234')).toBe('5.0.0');
  });
  it('タグに patch が付いていても、基準は X.Y として数える', () => {
    expect(parseGitDescribe('v6.0.9-3-gabc1234')).toBe('6.0.3');
  });
  it('git describe の形でなければ null', () => {
    expect(parseGitDescribe('')).toBeNull();
    expect(parseGitDescribe('6.0-1-gabc1234')).toBeNull();
    expect(parseGitDescribe('v6-1-gabc1234')).toBeNull();
  });
});

describe('detectAppVersion', () => {
  it('APP_VERSION があればそれを使う（Docker など .git の無いビルド向け）', () => {
    expect(detectAppVersion({ env: { APP_VERSION: 'v7.1.2' } as unknown as NodeJS.ProcessEnv, run: () => { throw new Error('git は無い'); } })).toBe('7.1.2');
  });
  it('git describe の結果からバージョンを作る', () => {
    let called: { cmd: string; args: string[]; opts: any } | null = null;
    const version = detectAppVersion({
      dir: '/app',
      env: {} as unknown as NodeJS.ProcessEnv,
      run: (cmd, args, opts) => { called = { cmd, args, opts }; return 'v6.0-42-gabc1234\n'; },
    });
    expect(version).toBe('6.0.42');
    expect(called).toMatchObject({ cmd: 'git', args: ['describe', '--tags', '--long', '--match', 'v[0-9]*'], opts: { cwd: '/app' } });
  });
  it('git が使えなければ null（でたらめな版は表示しない）', () => {
    expect(detectAppVersion({ env: {} as unknown as NodeJS.ProcessEnv, run: () => { throw new Error('not a git repository'); } })).toBeNull();
  });
});

describe('isNewerVersion', () => {
  it('数値として比べる（文字列比較ではない）', () => {
    expect(isNewerVersion('6.0.180', '6.0.179')).toBe(true);
    expect(isNewerVersion('6.0.100', '6.0.99')).toBe(true);
    expect(isNewerVersion('6.0.99', '6.0.100')).toBe(false);
  });
  it('新しいタグに上がったときは、patch が小さくても新しい', () => {
    expect(isNewerVersion('5.0.0', '4.2.199')).toBe(true);
    expect(isNewerVersion('6.1.0', '6.0.500')).toBe(true);
  });
  it('同じ版・古い版は新しい扱いにしない', () => {
    expect(isNewerVersion('6.0.180', '6.0.180')).toBe(false);
    expect(isNewerVersion('6.0.180', '6.0.181')).toBe(false);
  });
});
