'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import Icon from '@/components/ui/Icon';
import { CHIP_PREFIX, NO_FILTERS, addSearchHistory, buildSearchQuery, clearSearchHistory, countFilters, getSearchHistory, parseSearchChips, removeChipFromQuery, type SearchFilters } from './mail-search';

const FIELD = 'w-full min-h-10 md:min-h-0 rounded-lg border border-edge bg-panel px-2.5 py-1.5 text-base md:text-sm focus:border-mark focus:outline-hidden focus:ring-3 focus:ring-mark-soft';
// A name or an address, with suggestions from the address book
function ContactField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [suggestions, setSuggestions] = useState<{ name: string; email: string }[]>([]);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (value.length < 1) { setSuggestions([]); setOpen(false); return; }
    timer.current = setTimeout(async () => {
      try {
        const data = await fetch(`/api/contacts?q=${encodeURIComponent(value)}`).then(r => r.json());
        const items = ((data.contacts || []) as { name: string; email: string }[]).filter(c => c.email).slice(0, 6);
        setSuggestions(items); setOpen(items.length > 0);
      } catch { setOpen(false); }
    }, 200);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [value]);
  return (
    <div className="relative">
      <Labeled label={label}>
        <input type="text" value={value} onChange={e => onChange(e.target.value)} placeholder="名前またはアドレス" onBlur={() => setTimeout(() => setOpen(false), 150)} className={FIELD} />
      </Labeled>
      {open && (
        <div className="absolute top-full z-20 mt-1 w-full min-w-56 overflow-hidden rounded-xl border border-line bg-panel p-1 shadow-lg">
          {suggestions.map(s => (
            <button key={s.email} type="button" onMouseDown={e => { e.preventDefault(); onChange(s.email); setOpen(false); }}
              className="block min-h-10 w-full rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-soft md:min-h-0">
              <span className="block truncate font-medium text-ink">{s.name}</span>
              <span className="block truncate text-xs text-ink-3">{s.email}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const Labeled = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="block min-w-0"><span className="mb-1 block text-xs font-semibold text-ink-2">{label}</span>{children}</label>
);

// The search field of the mail list. `query` is the search in effect; typing changes nothing until it is sent (Enter, or 「この条件で検索」).
export default function SearchBar({ query, onSearch, onClear, focusKey, semantic }: {
  query: string;
  onSearch: (q: string) => void;
  onClear: () => void;
  /** Changes when the field should take the focus (the magnifier of the phone screen) */
  focusKey: number;
  /** 意味検索, when the server has it */
  semantic?: { on: boolean; onChange: (on: boolean) => void; down: boolean };
}) {
  const [words, setWords] = useState(query);
  const [filters, setFilters] = useState<SearchFilters>(NO_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const [history, setHistory] = useState<string[] | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => { setWords(query); }, [query]);
  useEffect(() => { if (focusKey) inputRef.current?.focus(); }, [focusKey]);
  const set = <K extends keyof SearchFilters>(key: K) => (value: SearchFilters[K]) => setFilters(f => ({ ...f, [key]: value }));
  const count = countFilters(filters);

  function submit(e: FormEvent) {
    e.preventDefault();
    const q = buildSearchQuery(words, filters);
    addSearchHistory(q);
    setWords(q); // the conditions are words of the search from here on
    setFilters(NO_FILTERS);
    setShowFilters(false);
    setHistory(null);
    onSearch(q);
  }

  const text = (key: 'subject' | 'body' | 'bcc' | 'mailbox' | 'assigned', label: string, placeholder: string) => (
    <Labeled label={label}><input type="text" value={filters[key]} onChange={e => set(key)(e.target.value)} placeholder={placeholder} className={FIELD} /></Labeled>
  );

  return (
    <form onSubmit={submit} role="search" className="space-y-2">
      <div className="relative">
        <div className="flex items-center rounded-lg border border-edge bg-panel pl-2.5 pr-1 focus-within:border-mark focus-within:ring-3 focus-within:ring-mark-soft">
          <Icon name="search" className="h-4 w-4 text-ink-3" strokeWidth={1.8} />
          <input
            type="search" ref={inputRef} enterKeyHint="search" placeholder="差出人、件名、内容で検索" aria-label="メールを検索" value={words}
            onChange={e => { setWords(e.target.value); setHistory(null); }}
            onFocus={() => { if (!words) setHistory(getSearchHistory()); }}
            onBlur={() => setTimeout(() => setHistory(null), 150)}
            className="min-h-10 min-w-0 flex-1 bg-transparent px-2 text-base text-ink placeholder-ink-3 focus:outline-hidden md:min-h-8.5 md:text-sm [&::-webkit-search-cancel-button]:appearance-none"
          />
          {query && (
            <button type="button" onClick={onClear} aria-label="検索をクリア" title="検索をクリア" className="grid h-9 w-9 shrink-0 place-items-center rounded-md text-ink-3 hover:bg-soft hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:h-7 md:w-7">
              <Icon name="close" className="h-4 w-4" strokeWidth={2} />
            </button>
          )}
          <button type="button" onClick={() => setShowFilters(v => !v)} aria-expanded={showFilters} aria-label={count > 0 ? `詳しい条件（${count}件入力中）` : '詳しい条件'}
            className={`flex h-9 shrink-0 items-center gap-1 rounded-md px-2 text-[0.8125rem] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:h-7 ${showFilters || count > 0 ? 'bg-soft font-semibold text-ink' : 'text-ink-2 hover:bg-soft hover:text-ink'}`}>
            <Icon d="M4 7h16M7 12h10M10 17h4" className="h-4 w-4" strokeWidth={1.8} />条件{count > 0 && <span className="tabular-nums">{count}</span>}
          </button>
        </div>
        {history && history.length > 0 && (
          <div className="absolute top-full z-30 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-line bg-panel p-1.5 shadow-lg">
            <div className="flex items-center justify-between pl-2.5">
              <span className="text-xs font-semibold text-ink-3">検索履歴</span>
              <button type="button" aria-label="検索履歴をクリア" onMouseDown={e => { e.preventDefault(); clearSearchHistory(); setHistory(null); }}
                className="min-h-10 rounded-md px-2.5 text-xs text-ink-2 hover:bg-soft hover:text-ink md:min-h-7">クリア</button>
            </div>
            {history.map(h => (
              <button key={h} type="button" onMouseDown={e => { e.preventDefault(); setHistory(null); onSearch(h); }}
                className="flex min-h-10 w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm text-ink-2 hover:bg-soft hover:text-ink md:min-h-8">
                <Icon name="clock" className="h-4 w-4 text-ink-3" /><span className="truncate">{h}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {semantic && (
        <label className="flex min-h-10 cursor-pointer select-none items-center gap-2 text-[0.8125rem] text-ink-2 md:min-h-0">
          <input type="checkbox" checked={semantic.on} onChange={e => semantic.onChange(e.target.checked)} className="h-4 w-4 shrink-0 rounded border-edge accent-primary" />
          意味検索
        </label>
      )}
      {semantic?.down && <p className="rounded-lg bg-wait-soft px-3 py-2 text-xs text-wait">意味検索を一時的に使えません。言葉が一致したメールだけを表示しています。</p>}

      {showFilters && (
        <div className="space-y-2.5 rounded-xl border border-line bg-side p-3">
          <div className="grid grid-cols-2 gap-2.5">
            <ContactField label="送信者" value={filters.from} onChange={set('from')} />
            <ContactField label="宛先" value={filters.to} onChange={set('to')} />
            <ContactField label="CC" value={filters.cc} onChange={set('cc')} />
            {text('bcc', 'BCC', '名前またはアドレス')}
            {text('subject', '件名', '件名の言葉')}
            {text('body', '本文', '本文の言葉')}
            {text('mailbox', 'メールボックス', 'メールボックス名')}
            {text('assigned', '担当者', '担当者名')}
            <Labeled label="期間（開始）"><input type="date" value={filters.after} onChange={e => set('after')(e.target.value)} className={FIELD} /></Labeled>
            <Labeled label="期間（終了）"><input type="date" value={filters.before} onChange={e => set('before')(e.target.value)} className={FIELD} /></Labeled>
            <Labeled label="ステータス">
              <select value={filters.status} onChange={e => set('status')(e.target.value)} className={FIELD}>
                <option value="">指定しない</option>
                <option value="open">未対応</option>
                <option value="in_progress">対応中</option>
                <option value="done">完了</option>
                <option value="waiting">保留</option>
              </select>
            </Labeled>
            <label className="flex min-h-10 cursor-pointer items-center gap-2 self-end text-sm text-ink-2 md:min-h-8.5">
              <input type="checkbox" checked={filters.attachment} onChange={e => set('attachment')(e.target.checked)} className="h-4 w-4 rounded border-edge accent-primary" />添付ファイルあり
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setFilters(NO_FILTERS); setShowFilters(false); }} className="btn btn-secondary btn-sm">閉じる</button>
            <button type="submit" className="btn btn-primary btn-sm">この条件で検索</button>
          </div>
        </div>
      )}

      {query && (
        <div className="flex flex-wrap items-center gap-1.5">
          {parseSearchChips(query).map((chip, i) => (
            <button key={i} type="button" onClick={() => onSearch(removeChipFromQuery(query, chip.raw))} aria-label={`${CHIP_PREFIX[chip.type]}${chip.value} を削除`} title="押すと、この条件を外します"
              className="inline-flex min-h-10 max-w-full items-center gap-1.5 rounded-md bg-soft pl-2.5 pr-1.5 text-xs font-medium text-ink hover:bg-line focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:min-h-6.5">
              {CHIP_PREFIX[chip.type] && <span className="shrink-0 text-ink-3">{CHIP_PREFIX[chip.type]}</span>}
              <span className="truncate">{chip.value}</span>
              <Icon name="close" className="h-3 w-3 text-ink-3" strokeWidth={2.4} />
            </button>
          ))}
        </div>
      )}
    </form>
  );
}
