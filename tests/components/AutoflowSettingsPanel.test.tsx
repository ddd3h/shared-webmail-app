import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import SettingsPanel from '@/components/autoflow/SettingsPanel';
import { DEFAULT_CONFIG } from '@/lib/autoflow/config';

// 「承認待ちの催促」: 締切日までに通知する回数を選ぶ。
const fetchMock = global.fetch as unknown as ReturnType<typeof vi.fn>;
let saved: any[] = [];

beforeEach(() => {
  vi.clearAllMocks();
  saved = [];
  fetchMock.mockImplementation(async (_url: string, init?: { method?: string; body?: string }) => {
    if (init?.method === 'PUT') { saved.push(JSON.parse(init.body!).config); return { ok: true, json: async () => ({ ok: true }) }; }
    return { ok: true, json: async () => ({ config: DEFAULT_CONFIG }) };
  });
});

const times = () => screen.findByLabelText('締切日までに通知する回数');
const daysBefore = () => screen.getByLabelText(/^締切日の/);

describe('SettingsPanel: 承認待ちの催促', () => {
  it('最初は OFF で、7日前から3回。送る日が見える', async () => {
    render(<SettingsPanel />);
    expect(await times()).toHaveValue('3');
    expect(screen.getByRole('checkbox', { name: '承認待ちの催促を有効にする' })).not.toBeChecked();
    expect(screen.getByText('送る日: 7日前・4日前・当日')).toBeInTheDocument();
  });

  it('回数を選ぶと送る日が変わり、保存できる', async () => {
    const user = userEvent.setup();
    render(<SettingsPanel />);
    await user.selectOptions(await times(), '5');
    expect(screen.getByText('送る日: 7日前・5日前・4日前・2日前・当日')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: '承認待ちの催促を有効にする' }));
    await user.click(screen.getByRole('button', { name: '保存する' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].approval).toEqual({ enabled: true, days_before: 7, times: 5 });
  });

  it('選べる回数は毎日1回まで。日数を減らすと丸めて保存し、戻せば選んだ回数に戻る', async () => {
    const user = userEvent.setup();
    render(<SettingsPanel />);
    await user.selectOptions(await times(), '8');
    fireEvent.change(daysBefore(), { target: { value: '2' } });
    expect(within(await times()).getAllByRole('option').map(o => o.textContent)).toEqual(['1回', '2回', '3回（毎日）']);
    expect(screen.getByText('送る日: 2日前・1日前・当日')).toBeInTheDocument();
    fireEvent.change(daysBefore(), { target: { value: '10' } });
    expect(await times()).toHaveValue('8');
    fireEvent.change(daysBefore(), { target: { value: '2' } });
    await user.click(screen.getByRole('button', { name: '保存する' }));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0].approval).toEqual({ enabled: false, days_before: 2, times: 3 });
  });

  it('ON にすると、経費の流れの説明から承認する人が外れる', async () => {
    const user = userEvent.setup();
    render(<SettingsPanel />);
    await times();
    expect(screen.getByText(/承認する人にもまとめて知らせます/)).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: '承認待ちの催促を有効にする' }));
    expect(screen.getByText(/下の「承認待ちの催促」で知らせます/)).toBeInTheDocument();
  });
});
