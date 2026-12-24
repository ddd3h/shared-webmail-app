'use client';
import { useEffect, useRef, type CSSProperties } from 'react';
import Icon from '@/components/ui/Icon';
import { MINUTES_PER_DAY, layoutDay, weekdayLabel, ymd, type Span } from '@/lib/calendar-view';

// The week and day views: one column per day, hours down the side, all-day items in a row above.

export type GridEvent = Span & { allDay: boolean; title: string; sub: string; color: string; open: () => void };
export type GridTodo = { id: string; title: string; done: boolean; overdue: boolean; open: () => void };

// An event in the color of the person it belongs to: a pale fill, a strong edge, and text dark enough to read on it.
export const eventTint = (color: string): CSSProperties => ({ background: `color-mix(in srgb, ${color} 13%, white)`, borderColor: color, color: `color-mix(in srgb, ${color} 62%, black)` });

const HOUR_PX = 48;
const PX_PER_MIN = HOUR_PX / 60;
const LABEL_W = '3.25rem';
const pad = (n: number) => String(n).padStart(2, '0');
const hm = (min: number) => `${pad(Math.floor(min / 60))}:${pad(Math.round(min % 60))}`;
const FOCUS_IN = 'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark';

export default function TimeGrid({ days, events, todosOn, today, canEdit, onCreate, onPickDay, emptyHint }: {
  days: Date[]; events: GridEvent[]; todosOn: (d: Date) => GridTodo[]; today: string; canEdit: boolean;
  onCreate: (day: Date, minutes: number) => void; onPickDay: (day: Date) => void; emptyHint?: string;
}) {
  const body = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => { if (body.current) body.current.scrollTop = 8 * HOUR_PX - 8; }, [days.length]); // start the view at 8:00
  // on a phone the week is wider than the screen: start with today's column in view (the hour labels stay put)
  useEffect(() => {
    const box = scroller.current, col = box?.querySelector<HTMLElement>(`[data-testid=day-column][data-date="${today}"]`);
    if (box && col) box.scrollLeft = Math.max(0, col.offsetLeft - box.clientWidth / 2 + col.offsetWidth / 2);
  }, [days, today]);
  const cols = { gridTemplateColumns: `${LABEL_W} repeat(${days.length}, minmax(0, 1fr))` };
  const timed = events.filter(e => !e.allDay);
  const allDay = (d: Date) => {
    const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    return events.filter(e => e.allDay && e.start < next && (e.end > d || (e.end.getTime() === e.start.getTime() && e.start >= d)));
  };
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const isEmpty = days.every(d => allDay(d).length === 0 && todosOn(d).length === 0 && layoutDay(timed, d).length === 0);

  return (
    <div className="relative border-t border-line md:flex md:min-h-0 md:flex-1 md:flex-col md:border-t-0">
    <div ref={scroller} data-testid="time-grid" className="overflow-x-auto md:flex md:min-h-0 md:flex-1 md:flex-col">
      <div className={`md:flex md:min-h-0 md:flex-1 md:flex-col ${days.length > 1 ? 'min-w-[44rem]' : ''}`}>
        <div className="grid border-b border-line text-center text-xs text-ink-3" style={cols}>
          <div className="sticky left-0 z-20 bg-panel" />
          {days.map(d => {
            const isToday = ymd(d) === today;
            return (
              <button key={ymd(d)} onClick={() => onPickDay(d)} aria-label={`${d.getMonth() + 1}月${d.getDate()}日（${weekdayLabel(d)}）を開く`} aria-current={isToday ? 'date' : undefined}
                className={`py-1.5 hover:bg-soft ${d.getDay() === 0 ? 'text-alert' : d.getDay() === 6 ? 'text-mark' : ''} ${FOCUS_IN}`}>
                <span className="block">{weekdayLabel(d)}</span>
                <span className={`mx-auto mt-0.5 grid h-6 w-fit min-w-6 place-items-center rounded-md px-1 text-[0.9375rem] font-bold ${isToday ? 'bg-primary text-white' : 'text-ink'}`}>{d.getDate()}</span>
              </button>
            );
          })}
        </div>

        <div className="grid border-b border-line" style={cols} aria-label="終日の予定とToDo">
          <div className="sticky left-0 z-20 flex items-start justify-end bg-panel px-1 pt-1 text-[11px] text-ink-3">終日</div>
          {days.map(d => (
            <div key={ymd(d)} className="min-h-7 space-y-0.5 border-l border-line p-0.5">
              {allDay(d).map(e => (
                <button key={e.id} onClick={e.open} data-testid="grid-allday" title={e.title}
                  className={`flex min-h-10 w-full items-center rounded-sm border-l-2 px-1.5 text-left text-xs leading-5 md:min-h-0 ${FOCUS_IN}`} style={eventTint(e.color)}>
                  <span className="truncate">{e.title}</span>
                </button>
              ))}
              {todosOn(d).map(t => (
                <button key={t.id} onClick={t.open} data-testid="todo-chip" title={t.title}
                  className={`flex min-h-10 w-full items-center gap-1 rounded-sm px-1 text-left text-xs leading-5 hover:bg-soft md:min-h-0 ${FOCUS_IN} ${t.done ? 'text-ink-3 line-through' : t.overdue ? 'font-medium text-alert' : 'text-ink-2'}`}>
                  <Icon name={t.done ? 'tick' : 'todo'} className="h-3 w-3 shrink-0" strokeWidth={2} />
                  <span className="truncate">{t.title}</span>
                </button>
              ))}
            </div>
          ))}
        </div>

        {/* overflow-x-clip keeps this div out of the horizontal scroll chain, so the sticky hour labels stay put on phones */}
        <div ref={body} className="max-h-[36rem] overflow-y-auto overflow-x-clip md:max-h-none md:min-h-80 md:flex-1">
          <div className="relative grid" style={{ ...cols, height: HOUR_PX * 24 }}>
            <div className="sticky left-0 z-20 bg-panel">
              {Array.from({ length: 23 }, (_, i) => i + 1).map(h => (
                <div key={h} className="absolute right-1 -translate-y-1/2 text-[11px] text-ink-3" style={{ top: h * HOUR_PX }}>{pad(h)}:00</div>
              ))}
            </div>
            {days.map(d => {
              const placed = layoutDay(timed, d);
              const isToday = ymd(d) === today;
              return (
                <div key={ymd(d)} data-testid="day-column" data-date={ymd(d)} className={`relative border-l border-line ${canEdit ? 'cursor-cell' : ''}`}
                  style={{ backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${HOUR_PX - 1}px, var(--color-line) ${HOUR_PX - 1}px, var(--color-line) ${HOUR_PX}px)` }}
                  onClick={e => {
                    if (!canEdit || e.target !== e.currentTarget) return; // only the empty part of the column, not an event
                    const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
                    onCreate(d, Math.min(MINUTES_PER_DAY - 30, Math.floor(y / PX_PER_MIN / 30) * 30));
                  }}>
                  {placed.map(p => {
                    const e = p.item;
                    return (
                      <button key={`${e.id}-${p.column}`} onClick={e.open} data-testid="grid-event" title={`${hm(p.top)}–${hm(p.top + p.height)} ${e.title}`}
                        className="absolute flex flex-col items-stretch justify-start overflow-hidden rounded-md border-l-3 px-1.5 text-left text-xs leading-4 outline-1 outline-panel focus-visible:z-30 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark focus-visible:ring-offset-2"
                        style={{ top: p.top * PX_PER_MIN, height: Math.max(14, p.height * PX_PER_MIN - 2), left: `${(p.column / p.columns) * 100}%`, width: `${100 / p.columns}%`, ...eventTint(e.color) }}>
                        <span className="block truncate font-semibold">{e.title}</span>
                        {p.height >= 40 && <span className="block truncate">{hm(p.top)}–{hm(p.top + p.height)}{e.sub ? ` ・ ${e.sub}` : ''}</span>}
                      </button>
                    );
                  })}
                  {isToday && <div aria-hidden className="pointer-events-none absolute inset-x-0 z-10 border-t border-alert before:absolute before:-top-1 before:left-0 before:h-2 before:w-2 before:rounded-full before:bg-alert" style={{ top: nowMin * PX_PER_MIN }} />}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
    {/* Overlay in the visible card width: the inner week grid can be wider than a phone screen and scroll sideways. */}
    {emptyHint && isEmpty && (
      <div className="pointer-events-none absolute inset-x-0 top-[107px] z-20 flex justify-center px-3">
        <p className="rounded-lg bg-soft px-3 py-1.5 text-xs text-ink-2">{emptyHint}</p>
      </div>
    )}
    </div>
  );
}
