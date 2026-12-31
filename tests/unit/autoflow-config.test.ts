import { describe, it, expect } from 'vitest';
import { DEFAULT_CONFIG, configSchema, parseConfig } from '@/lib/autoflow/config';

describe('オートフローの設定', () => {
  it('何も保存されていなければ、すべて OFF', () => {
    for (const raw of [null, undefined, '']) expect(parseConfig(raw)).toEqual(DEFAULT_CONFIG);
    expect(DEFAULT_CONFIG.report.enabled).toBe(false);
    expect(DEFAULT_CONFIG.expense).toEqual({ enabled: false, days_before: 3 });
    expect(DEFAULT_CONFIG.approval).toEqual({ enabled: false, days_before: 7, times: 3 });
    expect(DEFAULT_CONFIG.payment).toEqual({ enabled: false, days_before: 3 });
    expect(DEFAULT_CONFIG.confirm).toEqual({ enabled: false });
    expect(DEFAULT_CONFIG.fixed_pay).toEqual({ enabled: false });
    expect(DEFAULT_CONFIG.deductions).toEqual({ enabled: false, prefecture: '東京都', timing: 'next' });
    expect(DEFAULT_CONFIG.activity).toEqual({ enabled: false, days: 14 });
  });

  it('壊れた保存値は、すべて OFF の既定値に戻す（誤って通知が飛ばない）', () => {
    expect(parseConfig('{oops')).toEqual(DEFAULT_CONFIG);
    expect(parseConfig('{"expense":{"enabled":true,"days_before":999}}')).toEqual(DEFAULT_CONFIG);
  });

  it('一部だけ保存されていても、足りないところは既定値で補う', () => {
    expect(parseConfig('{"expense":{"enabled":true}}').expense).toEqual({ enabled: true, days_before: 3 });
  });

  it('控除の自動計算: 都道府県は 47 のどれか、徴収の時期は next / same だけ', () => {
    expect(configSchema.safeParse({ deductions: { enabled: true, prefecture: '大阪府', timing: 'same' } }).success).toBe(true);
    expect(configSchema.safeParse({ deductions: { prefecture: '東京' } }).success).toBe(false);
    expect(configSchema.safeParse({ deductions: { timing: 'later' } }).success).toBe(false);
    expect(parseConfig('{"deductions":{"enabled":true}}').deductions).toEqual({ enabled: true, prefecture: '東京都', timing: 'next' });
  });

  it('承認待ちの催促が入る前の保存値では、催促は OFF で、ほかの設定はそのまま', () => {
    const c = parseConfig('{"expense":{"enabled":true,"days_before":5}}');
    expect(c.approval).toEqual({ enabled: false, days_before: 7, times: 3 });
    expect(c.expense).toEqual({ enabled: true, days_before: 5 });
  });

  it('承認待ちの催促の回数は 1〜15 回', () => {
    for (const times of [1, 15]) expect(configSchema.safeParse({ approval: { enabled: true, days_before: 14, times } }).success, `${times}`).toBe(true);
    for (const times of [0, 16, 2.5]) expect(configSchema.safeParse({ approval: { enabled: true, days_before: 14, times } }).success, `${times}`).toBe(false);
  });

  it('日数は範囲の中だけ受け付ける', () => {
    expect(configSchema.safeParse({ expense: { enabled: true, days_before: 0 } }).success).toBe(false);
    expect(configSchema.safeParse({ payment: { enabled: true, days_before: 15 } }).success).toBe(false);
    expect(configSchema.safeParse({ payment: { enabled: true, days_before: 7 } }).success).toBe(true);
  });
});
