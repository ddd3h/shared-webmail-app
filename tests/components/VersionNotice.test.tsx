import { StrictMode } from 'react';
import { render, screen, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import VersionNotice from '@/components/VersionNotice';

// jsdom's localStorage is shadowed by Node's experimental global in this environment.
function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => { values.clear(); },
    getItem: key => values.get(key) ?? null,
    key: index => Array.from(values.keys())[index] ?? null,
    removeItem: key => { values.delete(key); },
    setItem: (key, value) => { values.set(key, String(value)); },
  };
}

beforeEach(() => {
  Object.defineProperty(window, 'localStorage', { configurable: true, value: memoryStorage() });
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('VersionNotice', () => {
  it('初めて開いたときは、保存するだけでポップアップは出さない', () => {
    render(<VersionNotice version="6.0.180" />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(window.localStorage.getItem('app-version')).toBe('6.0.180');
  });

  it('版が上がったら数秒だけポップアップを出し、そのあと消える', () => {
    window.localStorage.setItem('app-version', '6.0.179');
    render(<VersionNotice version="6.0.180" />);
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('アップデートしました。v6.0.180 になりました');
    expect(notice).toHaveTextContent('v6.0.179 から');
    expect(window.localStorage.getItem('app-version')).toBe('6.0.180');

    act(() => vi.advanceTimersByTime(5000));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('StrictMode の二重実行でも、ポップアップは数秒後に消える', () => {
    window.localStorage.setItem('app-version', '6.0.179');
    render(<StrictMode><VersionNotice version="6.0.180" /></StrictMode>);
    expect(screen.getByRole('status')).toHaveTextContent('v6.0.180');

    act(() => vi.advanceTimersByTime(5000));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('前の版に戻したときは「アップデートしました」と言わない', () => {
    window.localStorage.setItem('app-version', '6.0.181');
    render(<VersionNotice version="6.0.180" />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(window.localStorage.getItem('app-version')).toBe('6.0.180');
  });

  it('版が無ければ何もしない（.git の無いビルド）', () => {
    window.localStorage.setItem('app-version', '6.0.179');
    render(<VersionNotice version="" />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(window.localStorage.getItem('app-version')).toBe('6.0.179');
  });
});
