'use client';
import dynamic from 'next/dynamic';
import Segmented from '@/components/ui/Segmented';
import { useEffect, useState } from 'react';
import { flattenTree, type OrgData } from './types';
import { membersOfUnit } from './memberships';

// The diagram (cards that can be dragged, lines that follow) is loaded only when it is shown: it is a big piece of code.
const OrgDiagram = dynamic(() => import('./OrgDiagram'), { ssr: false, loading: () => <p className="text-sm text-ink-3">組織図を読み込んでいます…</p> });

type Mode = 'diagram' | 'list';

// The organisation chart everybody can see. As a diagram (the default) every 部署 is a card placed freely; as a list, each 部署 with its people.
export default function OrgChart({ data, onChanged }: { data: OrgData; onChanged: () => void }) {
  const [mode, setMode] = useState<Mode>('diagram');
  useEffect(() => { try { const m = localStorage.getItem('org-chart-mode'); if (m === 'list' || m === 'diagram') setMode(m); } catch { /* private mode etc. */ } }, []);
  const choose = (m: Mode) => { setMode(m); try { localStorage.setItem('org-chart-mode', m); } catch { /* private mode etc. */ } };

  if (data.units.length === 0) return <p className="text-sm text-ink-3">まだ組織が登録されていません。</p>;
  return (
    <div className="space-y-3">
      <Segmented label="表示" options={[{ k: 'diagram', l: '図' }, { k: 'list', l: '一覧' }]} value={mode} onChange={choose} />
      {mode === 'diagram' ? <OrgDiagram data={data} editable={data.me.is_admin} onChanged={onChanged} /> : <OrgList data={data} />}
    </div>
  );
}

// Each 部署 with its members and their 役職 there (the highest first). A person who belongs to several 部署 is listed under each of them.
function OrgList({ data }: { data: OrgData }) {
  const { units, members, positions } = data;
  const positionName = (id: string | null) => positions.find(p => p.id === id)?.name;
  const unassigned = members.filter(m => !m.memberships.some(x => units.some(u => u.id === x.unit_id)));
  return (
    <div className="rows">
      {flattenTree(units).map(({ unit, depth }) => {
        const people = membersOfUnit(data, unit.id);
        return (
          <section key={unit.id} aria-label={unit.name} className="row"><div style={{ marginLeft: `${Math.min(depth, 5) * 1.25}rem` }}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h3 className="text-base font-semibold text-ink md:text-sm">{unit.name}</h3>
              <span className="text-sm text-ink-3 md:text-xs">{people.length}人</span>
            </div>
            {people.length > 0 ? (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {people.map(({ member, position_id }) => (
                  <li key={member.id} className="rounded-md bg-soft px-2.5 py-1 text-sm text-ink-2 md:text-[0.8125rem]">
                    {member.name}{positionName(position_id) && <span className="ml-1 text-ink-3">{positionName(position_id)}</span>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1.5 text-sm text-ink-3 md:text-xs">（メンバーなし）</p>
            )}
          </div></section>
        );
      })}
      {unassigned.length > 0 && (
        <section aria-label="未所属" className="row">
          <h3 className="text-base font-semibold text-ink-2 md:text-sm">未所属 <span className="text-sm font-normal text-ink-3 md:text-xs">{unassigned.length}人</span></h3>
          <ul className="mt-2 flex flex-wrap gap-1.5">{unassigned.map(m => <li key={m.id} className="rounded-md bg-soft px-2.5 py-1 text-sm text-ink-2 md:text-[0.8125rem]">{m.name}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
