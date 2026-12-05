import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useDraft } from '@/hooks/useDraft';

type Call = { url: string; method: string; body: any };
let calls: Call[];
let releasePost: (() => void) | null;

beforeEach(() => {
  vi.useFakeTimers();
  calls = [];
  releasePost = null;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: any = {}) => {
    const method = init.method || 'GET';
    calls.push({ url, method, body: init.body ? JSON.parse(init.body) : null });
    if (method === 'POST') await new Promise<void>(r => { releasePost = r; });
    return { ok: true, status: 200, json: async () => ({ id: 'd1', updated_at: '2026-11-18T00:00:00Z' }) };
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('useDraft', () => {
  it('作成中に打った新しい内容は捨てず、同じ下書きの更新（PUT）で送る。POSTは1回だけ', async () => {
    const { result } = renderHook(() => useDraft());
    let first!: Promise<string | null>;
    act(() => { first = result.current.saveNow({ subject: 'テスト' }); });
    act(() => { void result.current.saveNow({ subject: 'テストメール' }); });
    await act(async () => { releasePost!(); await first; });
    expect(calls.map(c => c.method)).toEqual(['POST', 'PUT']);
    expect(calls[1].url).toBe('/api/drafts/d1');
    expect(calls[1].body.subject).toBe('テストメール');
  });

  it('入力から1秒以内に画面を閉じても、最後の内容を保存する', async () => {
    const { result, unmount } = renderHook(() => useDraft('d1'));
    act(() => result.current.scheduleSave({ subject: 'あ' }));
    unmount();
    await vi.advanceTimersByTimeAsync(10);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ method: 'PUT', url: '/api/drafts/d1' });
  });

  it('送信後の削除は、保存待ち・保存中の内容を捨て、下書きを作り直さない', async () => {
    const { result, unmount } = renderHook(() => useDraft());
    act(() => result.current.scheduleSave({ subject: 'あ' }));
    let del!: Promise<void>;
    act(() => { del = result.current.deleteDraft(); });
    await act(async () => { await del; });
    unmount();
    await vi.advanceTimersByTimeAsync(2000);
    expect(calls).toHaveLength(0);
  });
});

describe('useDraft 自動保存', () => {
  it('手を止めずに打ち続けても、5秒ごとに保存する', async () => {
    const { result } = renderHook(() => useDraft('d1'));
    for (let i = 0; i < 24; i++) { act(() => result.current.scheduleSave({ subject: `あ${i}` })); await vi.advanceTimersByTimeAsync(400); }
    const puts = calls.filter(c => c.method === 'PUT');
    expect(puts.length).toBeGreaterThanOrEqual(1);
    expect(puts.length).toBeLessThanOrEqual(2);
    expect(puts[0].body.subject).toMatch(/^あ/);
  });

  it('打ってから保存が始まるまでは dirty、終わると saved', async () => {
    const { result } = renderHook(() => useDraft('d1'));
    act(() => result.current.scheduleSave({ subject: 'あ' }));
    expect(result.current.status).toBe('dirty');
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(result.current.status).toBe('saved');
  });

  it('保存に失敗したら、内容を持ったまま5秒後に再試行する', async () => {
    let fail = true;
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: any = {}) => {
      calls.push({ url, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
      if (fail) return { ok: false, status: 500, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ id: 'd1', updated_at: 'x' }) };
    }));
    const { result } = renderHook(() => useDraft('d1'));
    act(() => result.current.scheduleSave({ subject: 'あ' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1100); });
    expect(result.current.status).toBe('error');
    fail = false;
    await act(async () => { await vi.advanceTimersByTimeAsync(5100); });
    expect(calls.filter(c => c.method === 'PUT')).toHaveLength(2);
    expect(result.current.status).toBe('saved');
  });
});
