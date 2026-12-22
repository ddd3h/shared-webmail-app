'use client';
import { useState } from 'react';
import { api, inp } from '@/components/work/ui';
import { flattenTree, type OrgData } from './types';

type Kind = 'expense' | 'evaluation';
const KINDS: { k: Kind; label: string; none: string; help: string }[] = [
  { k: 'expense', label: '経費の承認者', none: '指定なし（役職の権限で決まる）', help: '指定すると、この部署の経費は、指定した人（と管理者）だけが承認します' },
  { k: 'evaluation', label: '評価者', none: '指定なし（役職で決まる）', help: '指定すると、評価の開始時に、この部署のメンバーの評価者になります（複数のときは上の人。本人の評価は次の人）' },
];

type Status = { state: 'saving' | 'saved' | 'error'; text: string };

/** Why a change was refused, in words (the API answers with a code). */
async function reasonOf(res: Response): Promise<string> {
  const e = await res.json().catch(() => ({}));
  if (e.error === 'self_designation') return '自分を経費の承認者にはできません（管理者が指定します）';
  if (res.status === 403) return '指定する権限がありません';
  if (e.error === 'invalid_user') return 'その人は見つかりませんでした。画面を開き直してください';
  return '保存できませんでした。もう一度選んでください';
}

// 部署ごとに、経費の承認者と評価者を指定する（管理者・人事）。指定がなければ、役職の権限で決まる。
// 人を選ぶとすぐに保存し（「メンバー配置」のタブと同じ）、×で外したときも、すぐに保存する。結果は欄のすぐ横に出す。
export default function DesignationsPanel({ data, onChanged }: { data: OrgData; onChanged: () => void }) {
  // what was just saved, shown at once and used as the base of the next change (so two quick changes can't undo each other)
  const [local, setLocal] = useState<Record<string, string[]>>({});
  const [status, setStatus] = useState<Record<string, Status>>({});
  const tree = flattenTree(data.units);
  const keyOf = (unitId: string, kind: Kind) => `${unitId}:${kind}`;
  const named = (unitId: string, kind: Kind) =>
    local[keyOf(unitId, kind)] ?? (data.designations ?? []).filter(d => d.unit_id === unitId && d.kind === kind).map(d => d.user_id);
  const nameOf = (id: string) => data.members.find(m => m.id === id)?.name ?? '（不明）';

  async function save(unitId: string, kind: Kind, ids: string[]) {
    const key = keyOf(unitId, kind);
    const before = local[key];
    setLocal(l => ({ ...l, [key]: ids }));
    setStatus(s => ({ ...s, [key]: { state: 'saving', text: '保存中…' } }));
    const res = await api(`/api/org/units/${unitId}/designations`, 'PUT', { kind, user_ids: ids });
    if (res.ok) {
      setStatus(s => ({ ...s, [key]: { state: 'saved', text: '保存しました' } }));
      onChanged();
      return;
    }
    // refused: show what is really saved again
    setLocal(l => { const n = { ...l }; if (before) n[key] = before; else delete n[key]; return n; });
    const text = await reasonOf(res);
    setStatus(s => ({ ...s, [key]: { state: 'error', text } }));
  }

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <p className="hidden text-xs text-gray-500 md:block">部署ごとに、経費を承認する人と、人事評価の評価者を決めます。<b className="font-medium text-gray-700">人を選ぶとすぐに保存されます</b>（×で外したときも同じです）。指定しない部署は、役職の権限（承認・評価）で決まります。管理者と人事が設定できます。</p>
        <p className="text-xs text-gray-500 md:hidden">部署ごとに経費の承認者と評価者を決めます。<b className="font-medium text-gray-700">人を選ぶとすぐに保存されます</b>。</p>
      </div>
      {tree.length === 0 && <p className="text-sm text-gray-500">部署がありません</p>}
      <ul className="space-y-2">
        {tree.map(({ unit, depth }) => (
          <li key={unit.id} aria-label={unit.name} style={{ marginLeft: `${Math.min(depth, 5) * 1.25}rem` }} className="rounded-xl border border-gray-200 bg-white p-3 space-y-3">
            <div className="text-sm font-semibold text-gray-900">{unit.name}</div>
            {KINDS.map(({ k, label, none, help }) => {
              const ids = named(unit.id, k);
              const key = keyOf(unit.id, k);
              const st = status[key];
              const saving = st?.state === 'saving';
              return (
                <div key={k} className="space-y-1.5" data-testid={`designation-${k}`}>
                  <div className="text-xs font-medium text-gray-700">{label}<span className="ml-2 hidden font-normal text-gray-500 md:inline">{help}</span></div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ids.length === 0 && <span className="text-xs text-gray-500">{none}</span>}
                    {ids.map((id, i) => (
                      <span key={id} className="inline-flex items-center gap-1 rounded-full bg-blue-50 py-0.5 pl-2.5 pr-0.5 text-xs text-blue-800">
                        {k === 'evaluation' && ids.length > 1 && <span className="text-blue-400">{i + 1}.</span>}{nameOf(id)}
                        <button className="inline-flex h-10 w-10 items-center justify-center rounded-full text-base leading-none text-blue-400 transition-colors hover:bg-blue-100 hover:text-red-600 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-50 md:h-6 md:w-6 md:text-sm" disabled={saving} aria-label={`${unit.name}の${label}から${nameOf(id)}を外す`} onClick={() => save(unit.id, k, ids.filter(x => x !== id))}>×</button>
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <select className={`${inp} w-full max-w-none max-md:min-h-10 sm:max-w-56`} aria-label={`${unit.name}の${label}に加える人`} value="" disabled={saving}
                      onChange={e => { const id = e.target.value; if (id) void save(unit.id, k, [...ids, id]); }}>
                      <option value="">＋ 人を選んで加える</option>
                      {data.members.filter(m => !ids.includes(m.id)).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </select>
                    <span role="status" aria-live="polite"
                      className={`text-xs ${st?.state === 'error' ? 'text-red-600' : st?.state === 'saved' ? 'text-emerald-600' : 'text-gray-500'}`}>
                      {st?.text ?? ''}
                    </span>
                  </div>
                </div>
              );
            })}
          </li>
        ))}
      </ul>
    </div>
  );
}
