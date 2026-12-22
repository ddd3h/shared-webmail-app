'use client';
import { Suspense, useEffect, useState, useRef } from 'react';
import useSWR from 'swr';
import { UNREAD_KEY, refreshMail } from '@/lib/unread-client';
import { useRouter, useSearchParams } from 'next/navigation';
import ComposeForm, { type SendPayload } from '@/components/ComposeForm';
import ThreadRow, { SemanticDivider, mailboxDot, formatDate, type Thread } from '@/components/threads/ThreadRow';
import ImportancePanels, { DEFAULT_COLLAPSED, PANEL_MAX, PANEL_STEP, visibleImportanceRows, type Collapsed, type Panels } from '@/components/threads/ImportancePanels';
import { IMPORTANCE_LABELS, importanceReasonLabel, type ImportanceLevel } from '@/lib/importance';

function ComposeModal({
  onClose,
  onSent,
  initialDraftId,
  initialTo,
  initialSubject,
}: {
  onClose: () => void;
  onSent: () => void;
  initialDraftId?: string;
  initialTo?: string[];
  initialSubject?: string;
}) {
  async function handleSend(payload: SendPayload): Promise<string | null> {
    const fd = new FormData();
    fd.append('mailbox_id', payload.mailboxId);
    fd.append('to', JSON.stringify(payload.to));
    if (payload.cc.length) fd.append('cc', JSON.stringify(payload.cc));
    if (payload.bcc.length) fd.append('bcc', JSON.stringify(payload.bcc));
    fd.append('subject', payload.subject);
    fd.append('html', payload.html);
    fd.append('text', payload.text);
    payload.draftAttachmentIds.forEach(id => fd.append('draft_attachment_id', id));
    const res = await fetch('/api/messages/compose', { method: 'POST', body: fd });
    if (res.ok) { onSent(); return null; }  // ComposeForm calls onCancel (=onClose) after contact prompt
    const d = await res.json().catch(() => ({}));
    return d.error || '送信に失敗しました';
  }

  async function handleSchedule(payload: SendPayload, scheduledAt: Date): Promise<string | null> {
    const fd = new FormData();
    fd.append('mode', 'compose');
    fd.append('mailboxId', payload.mailboxId);
    fd.append('to', JSON.stringify(payload.to));
    if (payload.cc.length) fd.append('cc', JSON.stringify(payload.cc));
    if (payload.bcc.length) fd.append('bcc', JSON.stringify(payload.bcc));
    fd.append('subject', payload.subject);
    fd.append('html', payload.html);
    fd.append('text', payload.text);
    fd.append('scheduledAt', scheduledAt.toISOString());
    payload.draftAttachmentIds.forEach(id => fd.append('draft_attachment_id', id));
    const res = await fetch('/api/scheduled-sends', { method: 'POST', body: fd });
    if (res.ok) return null;  // ComposeForm calls onCancel (=onClose) itself
    const d = await res.json().catch(() => ({}));
    return d.error || '予約に失敗しました';
  }

  // ComposeForm owns its own modal shell (backdrop, header, minimize) for
  // mode="compose" — no wrapper markup needed here.
  return (
    <ComposeForm
      mode="compose"
      draftId={initialDraftId}
      initialTo={initialTo}
      initialSubject={initialSubject}
      onSend={handleSend}
      onSchedule={handleSchedule}
      onCancel={onClose}
    />
  );
}

const PERSONAL_TABS = [
  { id: '', label: 'すべて' },
  { id: 'unread', label: '未読' },
  { id: 'sent', label: '送信済み' },
  { id: 'drafts', label: '下書き' },
  { id: 'spam', label: '迷惑メール' },
] as const;

const TEAM_TABS = [
  { id: '', label: 'すべて' },
  { id: 'unread', label: '未読' },
  { id: 'mine', label: '自分の担当' },
  { id: 'open', label: '未対応' },
  { id: 'in_progress', label: '対応中' },
  { id: 'sent', label: '送信済み' },
  { id: 'drafts', label: '下書き' },
  { id: 'spam', label: '迷惑メール' },
] as const;

// ── Search helpers ──────────────────────────────────────────────────────────

const SEARCH_HISTORY_KEY = 'threads-search-history';
const SEMANTIC_KEY = 'threads-search-semantic';
// 重要度モード: the list's view (時系列 / 重要度) and which panels are folded, kept on this device
const VIEW_MODE_KEY = 'threads.view';
const PANELS_COLLAPSED_KEY = 'threads.importance.collapsed';
// the tabs that stay in date order: sent mail, drafts and spam are not sorted by importance
const DATE_ONLY_TABS = ['sent', 'drafts', 'spam'];
const START_LIMITS: Record<ImportanceLevel, number> = { high: PANEL_STEP, normal: PANEL_STEP, low: PANEL_STEP };

function readCollapsed(): Collapsed {
  try {
    const v = JSON.parse(localStorage.getItem(PANELS_COLLAPSED_KEY) || 'null');
    if (v && typeof v === 'object') return { high: !!v.high, normal: !!v.normal, low: !!v.low };
  } catch {}
  return DEFAULT_COLLAPSED;
}
function getSearchHistory(): string[] {
  try { return JSON.parse(localStorage.getItem(SEARCH_HISTORY_KEY) || '[]'); } catch { return []; }
}
function addSearchHistory(q: string) {
  if (!q.trim()) return;
  const h = getSearchHistory().filter(x => x !== q);
  h.unshift(q);
  localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(h.slice(0, 10)));
}

type SearchChipType = 'text'|'from'|'to'|'cc'|'bcc'|'subject'|'body'|'mailbox'|'status'|'assigned'|'after'|'before'|'attachment';
const CHIP_STYLE: Record<SearchChipType, string> = {
  text: 'bg-blue-100 text-blue-700 border-blue-200', from: 'bg-violet-100 text-violet-700 border-violet-200',
  to: 'bg-indigo-100 text-indigo-700 border-indigo-200', cc: 'bg-purple-100 text-purple-700 border-purple-200',
  bcc: 'bg-pink-100 text-pink-700 border-pink-200', subject: 'bg-sky-100 text-sky-700 border-sky-200',
  body: 'bg-cyan-100 text-cyan-700 border-cyan-200', mailbox: 'bg-amber-100 text-amber-700 border-amber-200',
  status: 'bg-emerald-100 text-emerald-700 border-emerald-200', assigned: 'bg-teal-100 text-teal-700 border-teal-200',
  after: 'bg-lime-100 text-lime-700 border-lime-200', before: 'bg-lime-100 text-lime-700 border-lime-200',
  attachment: 'bg-yellow-100 text-yellow-700 border-yellow-200',
};
const CHIP_PREFIX: Record<SearchChipType, string> = {
  text: '', from: '送信者:', to: '宛先:', cc: 'CC:', bcc: 'BCC:', subject: '件名:', body: '本文:',
  mailbox: 'MB:', status: 'ST:', assigned: '担当:', after: '以降:', before: '以前:', attachment: '',
};
function parseSearchChips(q: string): Array<{type: SearchChipType; value: string; raw: string}> {
  const chips: Array<{type: SearchChipType; value: string; raw: string}> = [];
  const prefixes: SearchChipType[] = ['from','to','cc','bcc','subject','body','mailbox','status','assigned','after','before'];
  for (const tok of q.trim().split(/\s+/)) {
    if (!tok) continue;
    if (tok.toLowerCase() === 'has:attachment') { chips.push({ type: 'attachment', value: '添付あり', raw: tok }); continue; }
    const ci = tok.indexOf(':');
    if (ci > 0) {
      const p = tok.toLowerCase().slice(0, ci) as SearchChipType;
      const v = tok.slice(ci + 1);
      if (v && prefixes.includes(p)) { chips.push({ type: p, value: v, raw: tok }); continue; }
    }
    chips.push({ type: 'text', value: tok, raw: tok });
  }
  return chips;
}
function removeChipFromQuery(q: string, raw: string): string {
  return q.split(/\s+/).filter(t => t !== raw).join(' ').trim();
}

// Contact autocomplete input used in filter panel
function ContactSuggestInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const [suggestions, setSuggestions] = useState<{name: string; email: string}[]>([]);
  const [open, setOpen] = useState(false);
  const debRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debRef.current) clearTimeout(debRef.current);
    if (value.length < 1) { setSuggestions([]); setOpen(false); return; }
    debRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/contacts?q=${encodeURIComponent(value)}`);
        const data = await res.json();
        const items = ((data.contacts || []) as {name: string; email: string}[]).filter(c => c.email).slice(0, 6);
        setSuggestions(items); setOpen(items.length > 0);
      } catch { setOpen(false); }
    }, 200);
    return () => { if (debRef.current) clearTimeout(debRef.current); };
  }, [value]);
  return (
    <div className="relative">
      <input type="text" value={value} onChange={e => onChange(e.target.value)} placeholder={placeholder}
        aria-label={placeholder}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="w-full px-3 py-2 sm:py-1.5 min-h-10 sm:min-h-0 text-base sm:text-sm border border-gray-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white" />
      {open && (
        <div className="absolute z-20 top-full mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg overflow-hidden">
          {suggestions.map((s, i) => (
            <button key={i} type="button" onMouseDown={e => { e.preventDefault(); onChange(s.email); setOpen(false); }}
              className="w-full text-left px-3 py-2.5 sm:py-2 min-h-10 sm:min-h-0 text-sm hover:bg-blue-50 transition-colors">
              <span className="font-medium text-gray-800">{s.name}</span>
              <span className="ml-2 text-xs text-gray-500">{s.email}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────────────

type DraftItem = {
  id: string;
  thread_id: string | null;
  to_raw: string | null;
  subject: string | null;
  is_shared: boolean;
  updated_at: string;
  mailbox: { display_name: string; type: string } | null;
  user: { name: string };
  thread: { subject: string } | null;
  _count: { attachments: number };
};

const AttachmentClip = () => (
  <svg className="shrink-0 w-3.5 h-3.5 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-label="添付あり">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
  </svg>
);

const fetcher = (url: string) => fetch(url, { cache: 'no-store' }).then(r => r.json());

const VIEW_COOKIE = 'mailbox_view';
const VIEW_COOKIE_MAX_AGE = 365 * 24 * 3600; // 1 year

function getViewCookie(): 'personal' | 'team' {
  if (typeof document === 'undefined') return 'personal';
  const m = document.cookie.match(/(?:^|;\s*)mailbox_view=([^;]+)/);
  return m?.[1] === 'team' ? 'team' : 'personal';
}

function setViewCookie(view: 'personal' | 'team') {
  document.cookie = `${VIEW_COOKIE}=${view}; path=/; max-age=${VIEW_COOKIE_MAX_AGE}; SameSite=Lax`;
}

function buildThreadsKey(view: string, tab: string, q: string, cursor?: { last: string; id: string }, semantic = false, mailboxId = '') {
  const params = new URLSearchParams();
  params.set('type', view);
  if (view === 'team' && mailboxId && !q) params.set('mailbox_id', mailboxId);
  if (tab === 'unread') params.set('unread', '1');
  else if (tab === 'mine') params.set('mine', '1');
  else if (tab === 'sent') params.set('sent', '1');
  else if (tab === 'assigned') params.set('assigned', '1');
  else if (tab === 'spam') params.set('spam', '1');
  else if (tab && tab !== 'all') params.set('status', tab);
  if (q) params.set('q', q);
  if (q && semantic) params.set('semantic', '1');
  if (cursor) { params.set('cursor', cursor.last); params.set('cursor_id', cursor.id); }
  return `/api/threads?${params}`;
}

// One panel of 重要度モード. 「さらに表示」 asks again with a larger limit: the rows already on screen stay while it loads,
// but only for the same list (same view, tab, mailbox and tier). Another tab starts empty, so no row of the old tab is
// left on screen to be clicked by mistake.
function usePanelData(key: string | null, base: string | null) {
  const r = useSWR(key, fetcher);
  const last = useRef<{ base: string | null; data: any }>({ base: null, data: undefined });
  if (r.data && key) last.current = { base, data: r.data };
  const data = r.data ?? (base && last.current.base === base ? last.current.data : undefined);
  return { data, isValidating: r.isValidating };
}

// The bulk bar's 「重要度」 menu (重要度モード): move the selected threads to a tier, for this mail only or for its sender too.
function ImportanceSelect({ onPick, disabled, className, placeholder }: { onPick: (level: ImportanceLevel, rememberSender: boolean) => void; disabled: boolean; className: string; placeholder: string }) {
  const levels: ImportanceLevel[] = ['high', 'normal', 'low'];
  return (
    <select
      data-testid="bulk-importance"
      aria-label="重要度を変える"
      defaultValue=""
      disabled={disabled}
      onChange={e => {
        const [level, remember] = e.target.value.split(':');
        e.target.value = '';
        if (level) onPick(level as ImportanceLevel, remember === 'sender');
      }}
      className={`${className} rounded-lg text-xs font-medium bg-white/15 text-white border border-white/20 cursor-pointer disabled:opacity-50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-white/70`}
      style={{ colorScheme: 'dark' }}
    >
      <option value="" className="text-gray-900 bg-white">{placeholder}</option>
      <optgroup label="このメールだけ" className="text-gray-900 bg-white">
        {levels.map(l => <option key={l} value={l} className="text-gray-900 bg-white">{IMPORTANCE_LABELS[l]}にする</option>)}
      </optgroup>
      <optgroup label="差出人も今後この段に" className="text-gray-900 bg-white">
        {levels.map(l => <option key={l} value={`${l}:sender`} className="text-gray-900 bg-white">{IMPORTANCE_LABELS[l]}にする（差出人も）</option>)}
      </optgroup>
    </select>
  );
}

function ThreadList() {
  const [initialized, setInitialized] = useState(false);
  const [showSpinner, setShowSpinner] = useState(false);
  const spinnerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [mailboxView, setMailboxView] = useState<'personal' | 'team'>('personal');
  const [tab, setTab] = useState('unread');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [filterFrom, setFilterFrom] = useState('');
  const [filterTo, setFilterTo] = useState('');
  const [filterCc, setFilterCc] = useState('');
  const [filterBcc, setFilterBcc] = useState('');
  const [filterSubject, setFilterSubject] = useState('');
  const [filterBody, setFilterBody] = useState('');
  const [filterMailbox, setFilterMailbox] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterAssigned, setFilterAssigned] = useState('');
  const [filterAfter, setFilterAfter] = useState('');
  const [filterBefore, setFilterBefore] = useState('');
  const [filterAttachment, setFilterAttachment] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  // phone: the search bar stays folded away until the magnifier is tapped (it also opens by itself while a search is active)
  const [searchOpen, setSearchOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (searchOpen) searchRef.current?.focus(); }, [searchOpen]);
  const [showHistory, setShowHistory] = useState(false);
  const [searchHistory, setSearchHistory] = useState<string[]>([]);
  // 意味検索: offered only when the server has an embedding service; the choice is remembered in this browser
  const { data: semanticStatus } = useSWR<{ enabled: boolean }>('/api/search/semantic', fetcher);
  const [viewMode, setViewMode] = useState<'time' | 'importance'>('time');
  const [panelLimit, setPanelLimit] = useState<Record<ImportanceLevel, number>>(START_LIMITS);
  const [collapsed, setCollapsed] = useState<Collapsed>(DEFAULT_COLLAPSED);
  const [semanticOn, setSemanticOn] = useState(true);
  useEffect(() => { try { if (localStorage.getItem(SEMANTIC_KEY) === '0') setSemanticOn(false); } catch {} }, []);
  const semanticSearch = !!semanticStatus?.enabled && semanticOn;
  // 共有メール: which shared mailboxes are shown (the person's own choice), and the chip that narrows the list to one of them
  const [mailboxFilter, setMailboxFilter] = useState('');
  const [showMailboxPicker, setShowMailboxPicker] = useState(false);
  const [pickerHidden, setPickerHidden] = useState<Set<string>>(new Set());
  const [pickerError, setPickerError] = useState('');
  const { data: teamView, mutate: mutateTeamView } = useSWR<{ items: { id: string; name: string; shown: boolean; unread: number }[] }>(mailboxView === 'team' ? '/api/mailboxes/team-view' : null, fetcher, { refreshInterval: 30_000 });
  const shownTeamMailboxes = (teamView?.items ?? []).filter(m => m.shown);
  const [showCompose, setShowCompose] = useState(false);
  const [openDraftId, setOpenDraftId] = useState<string | undefined>(undefined);
  const [initialTo, setInitialTo] = useState<string[] | undefined>(undefined);
  const [initialSubject, setInitialSubject] = useState<string | undefined>(undefined);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [isAllSelected, setIsAllSelected] = useState(false);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmDeleteDrafts, setConfirmDeleteDrafts] = useState(false);
  const [modernConfirm, setModernConfirm] = useState<{ title: string; message: string; onConfirm: () => void; confirmLabel?: string; tone?: 'primary' | 'danger' } | null>(null);
  const [modernAlert, setModernAlert] = useState<{ title: string; message: string } | null>(null);
  const [cursorStack, setCursorStack] = useState<Array<{ last: string; id: string }>>([]);
  const [syncing, setSyncing] = useState(false);
  const searchParams = useSearchParams();
  const router = useRouter();
  const listRef = useRef<HTMLDivElement>(null);
  const tabsNavRef = useRef<HTMLElement>(null);
  const [tabScroll, setTabScroll] = useState({ left: false, right: false });
  const lastSelectedIndexRef = useRef<number | null>(null);

  useEffect(() => {
    const compose = searchParams.get('compose');
    const name = searchParams.get('name');
    const subjectParam = searchParams.get('subject');
    if (compose) {
      const to = name ? [`${name} <${compose}>`] : [compose];
      setInitialTo(to);
      if (subjectParam) setInitialSubject(subjectParam);
      setShowCompose(true);
      // Clean up URL
      const newParams = new URLSearchParams(searchParams.toString());
      newParams.delete('compose');
      newParams.delete('name');
      newParams.delete('subject');
      const newQuery = newParams.toString();
      router.replace(`/threads${newQuery ? '?' + newQuery : ''}`);
    }
  }, [searchParams, router]);

  const currentCursor = cursorStack[cursorStack.length - 1];
  const isSearching = search.trim().length > 0;
  const searchPanelVisible = searchOpen || !!search || showFilters;
  const importanceMode = viewMode === 'importance' && !isSearching && !DATE_ONLY_TABS.includes(tab);
  const threadsKey = initialized && tab !== 'drafts' && !isSearching && !importanceMode ? buildThreadsKey(mailboxView, tab, search, currentCursor, false, mailboxFilter) : null;
  // one request per panel; the keys start with /api/threads, so refreshMail() reloads them with everything else
  const panelBase = (level: ImportanceLevel) =>
    initialized && importanceMode ? `${buildThreadsKey(mailboxView, tab, '', undefined, false, mailboxFilter)}&importance=${level}` : null;
  const panelKey = (level: ImportanceLevel) => {
    const base = panelBase(level);
    return base ? `${base}&limit=${panelLimit[level]}` : null;
  };
  const searchPersonalKey = initialized && isSearching ? buildThreadsKey('personal', '', search, undefined, semanticSearch) : null;
  const searchTeamKey = initialized && isSearching ? buildThreadsKey('team', '', search, undefined, semanticSearch) : null;
  const draftsKey = initialized && tab === 'drafts' ? '/api/drafts' : null;
  const unreadCountsKey = initialized ? UNREAD_KEY : null;

  const { data: threadResult, isValidating: threadsValidating, mutate: mutateThreads } = useSWR(threadsKey, fetcher);
  const { data: searchPersonalResult, isValidating: searchPersonalValidating } = useSWR(searchPersonalKey, fetcher);
  const { data: searchTeamResult, isValidating: searchTeamValidating } = useSWR(searchTeamKey, fetcher);
  const { data: draftResult, isValidating: draftsValidating, mutate: mutateDrafts } = useSWR(draftsKey, fetcher);
  const { data: unreadResult } = useSWR(unreadCountsKey, fetcher);
  const highPanel = usePanelData(panelKey('high'), panelBase('high'));
  const normalPanel = usePanelData(panelKey('normal'), panelBase('normal'));
  const lowPanel = usePanelData(panelKey('low'), panelBase('low'));
  const panelOf = (r: typeof highPanel, level: ImportanceLevel) => ({
    items: (r.data?.items || []) as Thread[],
    total: (r.data?.totalCount || 0) as number,
    loaded: !!r.data,
    loadingMore: r.isValidating && (r.data?.items?.length ?? 0) < panelLimit[level],
  });
  const panels: Panels = { high: panelOf(highPanel, 'high'), normal: panelOf(normalPanel, 'normal'), low: panelOf(lowPanel, 'low') };

  const threads: Thread[] = isSearching
    ? (() => {
        const all: Thread[] = [...(searchPersonalResult?.items || []), ...(searchTeamResult?.items || [])];
        // the word hits by date, then the ones only close in meaning, closest first
        const byWords = all.filter(t => t.match !== 'semantic').sort((a, b) => new Date(b.last).getTime() - new Date(a.last).getTime());
        const byMeaning = all.filter(t => t.match === 'semantic').sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
        return [...byWords, ...byMeaning];
      })()
    : importanceMode
      ? visibleImportanceRows(panels, collapsed)
      : threadResult?.items || [];
  const firstSemanticIndex = threads.findIndex(t => t.match === 'semantic');
  const semanticDown = isSearching && semanticSearch && (searchPersonalResult?.semantic?.used === false || searchTeamResult?.semantic?.used === false);
  const drafts: DraftItem[] = draftResult?.drafts || [];
  const nextCursor: { last: string; id: string } | null = (!isSearching && threadResult?.nextCursor) || null;
  const personalUnread: number = unreadResult?.personal || 0;
  const teamUnread: number = unreadResult?.team || 0;

  const isLoading = (tab !== 'drafts' && !isSearching && !threadResult && threadsValidating) ||
                    (isSearching && (searchPersonalValidating || searchTeamValidating) && !searchPersonalResult && !searchTeamResult) ||
                    (tab === 'drafts' && !draftResult && draftsValidating) ||
                    (importanceMode && (!highPanel.data || !normalPanel.data || !lowPanel.data));

  useEffect(() => {
    if (isLoading) {
      spinnerTimerRef.current = setTimeout(() => setShowSpinner(true), 200);
    } else {
      if (spinnerTimerRef.current) clearTimeout(spinnerTimerRef.current);
      setShowSpinner(false);
    }
    return () => { if (spinnerTimerRef.current) clearTimeout(spinnerTimerRef.current); };
  }, [isLoading]);

  const selectionMode = selected.size > 0;
  const currentTabs = mailboxView === 'personal' ? PERSONAL_TABS : TEAM_TABS;

  function toggleSelect(id: string, index: number) {
    lastSelectedIndexRef.current = index;
    setIsAllSelected(false);
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function rangeSelect(toIndex: number) {
    const from = lastSelectedIndexRef.current;
    if (from === null) return false;
    const start = Math.min(from, toIndex);
    const end = Math.max(from, toIndex);
    const rangeIds = threads.slice(start, end + 1).map(t => t.id);
    setIsAllSelected(false);
    setSelected(prev => {
      const next = new Set(prev);
      rangeIds.forEach(id => next.add(id));
      return next;
    });
    lastSelectedIndexRef.current = toIndex;
    return true;
  }

  function selectAll() {
    if (selected.size === threads.length && threads.length > 0) {
      setSelected(new Set());
      setIsAllSelected(false);
      lastSelectedIndexRef.current = null;
    } else {
      setSelected(new Set(threads.map(t => t.id)));
      setIsAllSelected(false);
    }
  }

  const totalCount = isSearching
    ? (searchPersonalResult?.totalCount || 0) + (searchTeamResult?.totalCount || 0)
    : importanceMode
      ? panels.high.total + panels.normal.total + panels.low.total
      : threadResult?.totalCount || 0;

  const activeFilterCount =
    [filterFrom, filterTo, filterCc, filterBcc, filterSubject, filterBody, filterMailbox, filterStatus, filterAssigned, filterAfter, filterBefore]
      .filter(v => v.trim()).length + (filterAttachment ? 1 : 0);
  const emptyTitle = isSearching
    ? '一致するメールはありません'
    : tab === 'unread'
      ? '未読のメールはありません'
      : tab === 'sent'
        ? '送信済みのメールはありません'
        : tab === 'spam'
          ? '迷惑メールはありません'
          : tab === 'mine'
            ? '担当のメールはありません'
            : 'メールはありません';

  async function performBulkAction(action: string, extra: any = {}) {
    const filters = {
      status: (!isSearching && (tab === 'all' || tab === 'unread' || tab === 'sent' || tab === 'mine' || tab === 'assigned' || tab === 'spam')) ? undefined : tab,
      type: mailboxView,
      mailbox_id: mailboxView === 'team' && !search ? mailboxFilter || undefined : undefined,
      q: search || undefined,
      mine: tab === 'mine' ? '1' : '0',
      unread: tab === 'unread' ? '1' : '0',
      sent: tab === 'sent' ? '1' : '0',
      assigned: tab === 'assigned' ? '1' : '0',
      spam: tab === 'spam' ? '1' : '0'
    };

    // Pre-validation for delete
    if (action === 'delete') {
      const vres = await fetch('/api/threads/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          ids: isAllSelected ? undefined : [...selected],
          all: isAllSelected,
          filters,
          validate_only: true
        })
      });
      const vdata = await vres.json();
      if (vdata.error === 'approval_required_warning') {
        setModernConfirm({
          title: '大量削除の承認リクエスト',
          message: vdata.message,
          onConfirm: () => executeBulkAction(action, filters, extra)
        });
        return;
      }
    }

    await executeBulkAction(action, filters, extra);
  }

  async function executeBulkAction(action: string, filters: any, extra: any = {}) {
    setBulkLoading(true);
    const res = await fetch('/api/threads/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action,
        status: extra.status,
        importance: extra.importance,
        remember_sender: extra.remember_sender,
        ids: isAllSelected ? undefined : [...selected],
        all: isAllSelected,
        filters
      })
    });

    const data = await res.json();
    if (data.message) {
      setModernAlert({
        title: data.ok ? '完了' : 'リクエスト完了',
        message: data.message
      });
    }

    setSelected(new Set());
    setIsAllSelected(false);
    setConfirmDelete(false);
    setBulkLoading(false);
    refreshMail(); // the list and the unread counts
  }

  async function bulkMarkRead() { await performBulkAction('read'); }
  async function bulkMarkUnread() { await performBulkAction('unread'); }
  async function bulkSetStatus(status: string) { await performBulkAction('status', { status }); }
  async function bulkDelete() { await performBulkAction('delete'); }
  async function bulkMarkSpam() { await performBulkAction('spam'); }
  async function bulkSetImportance(importance: ImportanceLevel, rememberSender: boolean) {
    await performBulkAction('importance', { importance, remember_sender: rememberSender });
  }

  function switchViewMode(mode: 'time' | 'importance') {
    if (mode === viewMode) return;
    window.scrollTo(0, 0);
    setViewMode(mode);
    try { localStorage.setItem(VIEW_MODE_KEY, mode); } catch {}
    setCursorStack([]);
    setPanelLimit(START_LIMITS);
    setSelected(new Set());
    setIsAllSelected(false);
    setConfirmDelete(false);
    lastSelectedIndexRef.current = null;
  }

  function togglePanel(level: ImportanceLevel) {
    setCollapsed(prev => {
      const next = { ...prev, [level]: !prev[level] };
      try { localStorage.setItem(PANELS_COLLAPSED_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
    // the row numbers change: a shift-click range must start again
    setSelected(new Set());
    lastSelectedIndexRef.current = null;
  }

  function showMore(level: ImportanceLevel) {
    setPanelLimit(prev => ({ ...prev, [level]: Math.min(prev[level] + PANEL_STEP, PANEL_MAX) }));
  }
  async function bulkUnspam() { await performBulkAction('unspam'); }

  async function bulkDeleteDrafts() {
    setBulkLoading(true);
    await Promise.all([...selected].map(id =>
      fetch(`/api/drafts/${id}`, { method: 'DELETE' })
    ));
    setSelected(new Set());
    setConfirmDeleteDrafts(false);
    setBulkLoading(false);
    mutateDrafts();
  }

  // Restore scroll position when coming back
  useEffect(() => {
    const savedScroll = sessionStorage.getItem('threads-scroll');
    if (savedScroll && listRef.current) {
      requestAnimationFrame(() => {
        window.scrollTo(0, parseInt(savedScroll));
        sessionStorage.removeItem('threads-scroll');
      });
    }
  }, [threadResult, highPanel.data, normalPanel.data, lowPanel.data]);

  // The active tab stays in view on phones (the row scrolls sideways when there are many tabs).
  useEffect(() => {
    const nav = tabsNavRef.current;
    if (!nav) return;
    const active = nav.querySelector<HTMLElement>('[data-active-tab="true"]');
    if (active && nav.scrollWidth > nav.clientWidth) {
      const centered = active.offsetLeft - (nav.clientWidth - active.offsetWidth) / 2;
      nav.scrollLeft = Math.max(0, Math.min(centered, nav.scrollWidth - nav.clientWidth));
    }
    updateTabScroll();
  }, [tab, mailboxView, isSearching, initialized]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    updateTabScroll();
    window.addEventListener('resize', updateTabScroll);
    return () => window.removeEventListener('resize', updateTabScroll);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function updateTabScroll() {
    const nav = tabsNavRef.current;
    if (!nav) return;
    const left = nav.scrollLeft > 2;
    const right = nav.scrollLeft + nav.clientWidth < nav.scrollWidth - 2;
    setTabScroll(prev => (prev.left === left && prev.right === right ? prev : { left, right }));
  }

  // Escape closes the small confirm/alert dialogs and the mailbox picker.
  useEffect(() => {
    if (!modernConfirm && !modernAlert) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setModernConfirm(null); setModernAlert(null); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [modernConfirm, modernAlert]);

  useEffect(() => {
    if (!showMailboxPicker) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setShowMailboxPicker(false); setPickerError(''); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showMailboxPicker]);

  useEffect(() => {
    const urlView = searchParams.get('view') as 'personal' | 'team' | null;
    const view = urlView ?? getViewCookie();
    if (urlView) setViewCookie(urlView);
    const savedTab = sessionStorage.getItem('threads-tab');
    sessionStorage.removeItem('threads-tab');
    const rawTab = savedTab ?? searchParams.get('tab') ?? 'unread';
    setMailboxView(view);
    setTab(rawTab === 'all' ? '' : rawTab);
    try {
      if (localStorage.getItem(VIEW_MODE_KEY) === 'importance') setViewMode('importance');
      setCollapsed(readCollapsed());
    } catch {}
    const q = searchParams.get('q');
    if (q) { setSearch(q); setSearchInput(q); }
    setInitialized(true);
  }, []);

  function resetFilters() {
    setSearchInput('');
    setFilterFrom(''); setFilterTo(''); setFilterCc(''); setFilterBcc('');
    setFilterSubject(''); setFilterBody(''); setFilterMailbox(''); setFilterStatus(''); setFilterAssigned('');
    setFilterAfter(''); setFilterBefore('');
    setFilterAttachment(false);
    setShowFilters(false);
    setShowHistory(false);
    setSearch('');
  }

  function switchView(view: 'personal' | 'team') {
    // A shorter list would make the browser clamp the scroll position after the switch and
    // move the segment control at the top. Start the new view at the top instead.
    window.scrollTo(0, 0);
    setViewCookie(view);
    setMailboxView(view);
    setMailboxFilter('');
    setTab('unread');
    setCursorStack([]);
    setPanelLimit(START_LIMITS);
    resetFilters();
    setSelected(new Set());
    setConfirmDelete(false);
    lastSelectedIndexRef.current = null;
    sessionStorage.setItem('threads-view', view);
  }

  function switchTab(newTab: string) {
    // Same as switchView: do not let the page height change pull the tabs and the segment
    // control around while the new list loads.
    window.scrollTo(0, 0);
    setTab(newTab);
    setCursorStack([]);
    setPanelLimit(START_LIMITS);
    resetFilters();
    setSelected(new Set());
    setConfirmDelete(false);
    lastSelectedIndexRef.current = null;
  }

  function buildQuery() {
    const parts: string[] = [];
    if (searchInput.trim()) parts.push(searchInput.trim());
    if (filterFrom.trim()) parts.push(`from:${filterFrom.trim()}`);
    if (filterTo.trim()) parts.push(`to:${filterTo.trim()}`);
    if (filterCc.trim()) parts.push(`cc:${filterCc.trim()}`);
    if (filterBcc.trim()) parts.push(`bcc:${filterBcc.trim()}`);
    if (filterSubject.trim()) parts.push(`subject:${filterSubject.trim()}`);
    if (filterBody.trim()) parts.push(`body:${filterBody.trim()}`);
    if (filterMailbox.trim()) parts.push(`mailbox:${filterMailbox.trim()}`);
    if (filterStatus) parts.push(`status:${filterStatus}`);
    if (filterAssigned.trim()) parts.push(`assigned:${filterAssigned.trim()}`);
    if (filterAfter) parts.push(`after:${filterAfter}`);
    if (filterBefore) parts.push(`before:${filterBefore}`);
    if (filterAttachment) parts.push('has:attachment');
    return parts.join(' ');
  }

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    const q = buildQuery();
    addSearchHistory(q);
    setSearch(q);
    setSearchInput(q);
    setShowHistory(false);
    setShowFilters(false);
    setTab('');
    setCursorStack([]);
  }

  function handleRemoveChip(raw: string) {
    const newSearch = removeChipFromQuery(search, raw);
    setSearch(newSearch);
    setSearchInput(newSearch);
    setCursorStack([]);
  }

  function clearSearch() {
    resetFilters();
    setCursorStack([]);
  }

  function handleRowClick(e: React.MouseEvent, id: string, index: number) {
    if (selectionMode) {
      if (e.shiftKey && rangeSelect(index)) return;
      toggleSelect(id, index);
      return;
    }
    sessionStorage.setItem('threads-scroll', String(window.scrollY));
    sessionStorage.setItem('threads-tab', tab);
    const back = isSearching ? `?q=${encodeURIComponent(search)}` : '';
    router.push(`/threads/${id}${back ? `?back=${encodeURIComponent(back)}` : ''}`);
  }

  function handleCheckboxClick(e: React.MouseEvent, id: string, index: number) {
    e.stopPropagation();
    if (e.shiftKey && lastSelectedIndexRef.current !== null) {
      rangeSelect(index);
    } else {
      toggleSelect(id, index);
    }
  }

  function confirmDeleteDraft(d: DraftItem) {
    setModernConfirm({
      title: '下書きを削除',
      message: 'この下書きを削除しますか？元に戻せません。',
      confirmLabel: '削除する',
      tone: 'danger',
      onConfirm: () => {
        void fetch(`/api/drafts/${d.id}`, { method: 'DELETE' }).then(() => mutateDrafts());
      },
    });
  }


  return (
    <div className="space-y-0">
      {showCompose && (
        <ComposeModal
          onClose={() => { setShowCompose(false); setOpenDraftId(undefined); setInitialTo(undefined); setInitialSubject(undefined); }}
          onSent={() => { refreshMail(); }}
          initialDraftId={openDraftId}
          initialTo={initialTo}
          initialSubject={initialSubject}
        />
      )}

      {modernConfirm && (
        <div className="fixed inset-0 z-100 flex items-center justify-center p-4 bg-black/40 backdrop-blur-[2px]" onClick={() => setModernConfirm(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="modern-confirm-title" aria-describedby="modern-confirm-message" className="bg-white rounded-2xl shadow-2xl max-w-sm w-full overflow-hidden animate-in fade-in zoom-in duration-200" onClick={e => e.stopPropagation()}>
            <div className="p-6">
              <div className={`w-12 h-12 rounded-full flex items-center justify-center mb-4 ${modernConfirm.tone === 'danger' ? 'bg-red-100 text-red-600' : 'bg-amber-100 text-amber-600'}`}>
                <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  {modernConfirm.tone === 'danger' ? (
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  ) : (
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                  )}
                </svg>
              </div>
              <h3 id="modern-confirm-title" className="text-lg font-bold text-gray-900 mb-2">{modernConfirm.title}</h3>
              <p id="modern-confirm-message" className="text-sm text-gray-500 leading-relaxed whitespace-pre-line">{modernConfirm.message}</p>
            </div>
            <div className="bg-gray-50 px-6 py-4 flex gap-3">
              <button
                type="button"
                onClick={() => setModernConfirm(null)}
                className="flex-1 min-h-10 sm:min-h-0 px-4 py-2 text-sm font-semibold text-gray-700 bg-white border border-gray-300 rounded-xl hover:bg-gray-50 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gray-400"
              >
                キャンセル
              </button>
              <button
                type="button"
                onClick={() => { const fn = modernConfirm.onConfirm; setModernConfirm(null); fn(); }}
                className={`flex-1 min-h-10 sm:min-h-0 px-4 py-2 text-sm font-semibold text-white rounded-xl transition-colors shadow-xs focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-offset-2 ${
                  modernConfirm.tone === 'danger'
                    ? 'bg-red-600 hover:bg-red-700 focus-visible:ring-red-500'
                    : 'bg-blue-600 hover:bg-blue-700 shadow-blue-200 focus-visible:ring-blue-500'
                }`}
              >
                {modernConfirm.confirmLabel ?? 'リクエスト'}
              </button>
            </div>
          </div>
        </div>
      )}

      {modernAlert && (
        <div className="fixed inset-0 z-100 flex items-center justify-center p-4 bg-black/40 backdrop-blur-[2px]" onClick={() => setModernAlert(null)}>
          <div role="dialog" aria-modal="true" aria-labelledby="modern-alert-title" aria-describedby="modern-alert-message" className="bg-white rounded-2xl shadow-2xl max-w-sm w-full overflow-hidden animate-in fade-in zoom-in duration-200" onClick={e => e.stopPropagation()}>
            <div className="p-6 text-center">
              <div className={`w-12 h-12 rounded-full mx-auto flex items-center justify-center mb-4 ${
                modernAlert.title === '完了' ? 'bg-green-100 text-green-600' : 'bg-blue-100 text-blue-600'
              }`}>
                {modernAlert.title === '完了' ? (
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                  </svg>
                ) : (
                  <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                )}
              </div>
              <h3 id="modern-alert-title" className="text-lg font-bold text-gray-900 mb-2">{modernAlert.title}</h3>
              <p id="modern-alert-message" className="text-sm text-gray-500 leading-relaxed whitespace-pre-line">{modernAlert.message}</p>
            </div>
            <div className="bg-gray-50 px-6 py-4">
              <button
                type="button"
                onClick={() => setModernAlert(null)}
                className="w-full min-h-10 sm:min-h-0 px-4 py-2.5 text-sm font-semibold text-white bg-gray-900 rounded-xl hover:bg-gray-800 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-gray-500 focus-visible:ring-offset-2"
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="mb-4 space-y-2">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold text-gray-900">メール</h1>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <button
              onClick={() => {
                if (search) { setSearchOpen(true); searchRef.current?.focus(); return; }
                if (searchOpen && showFilters) setShowFilters(false);
                setSearchOpen(v => !v);
              }}
              aria-expanded={searchPanelVisible} aria-label="検索を開く"
              className={`sm:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border ${searchPanelVisible ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-gray-300 text-gray-600'}`}
            >
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden>
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
            </button>
            <button
              onClick={() => setShowCompose(true)}
              className="inline-flex items-center justify-center gap-2 rounded-full bg-linear-to-br from-blue-500 to-indigo-600 text-white font-semibold shadow-md hover:shadow-lg hover:from-blue-600 hover:to-indigo-700 active:scale-95 transition-all duration-150 w-10 h-10 p-0 sm:w-auto sm:h-auto sm:px-4 sm:py-2"
              title="新規メール作成" aria-label="新規メール作成"
            >
              <svg className="w-5 h-5 sm:w-4 sm:h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
              </svg>
              <span className="hidden sm:inline text-sm">新規メール</span>
            </button>
            <button
              onClick={async () => {
                if (syncing) return;
                setSyncing(true);
                try {
                  const boxes: { id: string }[] = await fetch('/api/mailboxes?mine=1', { cache: 'no-store' }).then(r => r.json()).catch(() => []);
                  await Promise.allSettled(
                    boxes.map(mb => fetch(`/api/mailboxes/${mb.id}/resync`, { method: 'POST' }))
                  );
                } catch {}
                if (tab === 'drafts') await mutateDrafts(); else await refreshMail();
                setSyncing(false);
              }}
              disabled={syncing}
              aria-label="更新"
              className="inline-flex items-center justify-center w-10 h-10 sm:w-auto sm:h-auto rounded-lg text-gray-500 hover:text-gray-700 hover:bg-gray-100 transition-colors disabled:opacity-50 sm:p-1.5"
              title="更新"
            >
              <svg className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
            </button>
          </div>
        </div>

        {/* Search bar */}
        <form onSubmit={handleSearch} className={`space-y-2 ${searchPanelVisible ? "" : "hidden sm:block"}`}>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <svg className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="search" ref={searchRef}
                placeholder="検索…（from: to: subject: など）"
                aria-label="メールを検索"
                value={searchInput}
                onChange={(e) => { setSearchInput(e.target.value); setShowHistory(false); }}
                onFocus={() => { if (!searchInput) { setSearchHistory(getSearchHistory()); setShowHistory(true); } }}
                onBlur={() => setTimeout(() => setShowHistory(false), 150)}
                className="w-full pl-9 pr-3 py-1.5 min-h-10 sm:min-h-0 text-base sm:text-sm border border-gray-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 focus:border-blue-500 bg-white [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
              />
              {/* Search history dropdown */}
              {showHistory && searchHistory.length > 0 && (
                <div className="absolute z-20 top-full mt-1 w-full max-h-64 overflow-y-auto bg-white border border-gray-200 rounded-lg shadow-lg overflow-hidden">
                  <div className="flex items-center justify-between px-3 py-1.5 border-b border-gray-100 sticky top-0 bg-white">
                    <span className="text-xs font-medium text-gray-500">検索履歴</span>
                    <button type="button" aria-label="検索履歴をクリア" onMouseDown={e => { e.preventDefault(); localStorage.removeItem(SEARCH_HISTORY_KEY); setSearchHistory([]); setShowHistory(false); }}
                      className="inline-flex items-center justify-center min-h-10 sm:min-h-8 px-2.5 rounded-md text-xs text-gray-600 hover:text-red-600 hover:bg-gray-100 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500">クリア</button>
                  </div>
                  {searchHistory.map((h, i) => (
                    <button key={i} type="button" onMouseDown={e => {
                      e.preventDefault();
                      setSearchInput(h); setSearch(h); setShowHistory(false);
                      setTab(''); setCursorStack([]);
                    }} className="w-full text-left px-3 py-2.5 sm:py-2 min-h-10 sm:min-h-0 text-sm text-gray-700 hover:bg-gray-50 transition-colors flex items-center gap-2">
                      <svg className="w-3.5 h-3.5 text-gray-500 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <span className="truncate">{h}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={() => setShowFilters(v => !v)}
              aria-label={activeFilterCount > 0 ? `詳細フィルター（${activeFilterCount}件適用中）` : '詳細フィルター'}
              aria-expanded={showFilters}
              className={`flex items-center justify-center gap-1.5 min-w-10 min-h-10 sm:min-w-0 sm:min-h-0 px-2 sm:px-3 py-2 sm:py-1.5 text-sm rounded-lg border transition-colors shrink-0 ${
                showFilters || activeFilterCount > 0
                  ? 'border-blue-500 bg-blue-50 text-blue-700'
                  : 'border-gray-300 text-gray-600 hover:bg-gray-50'
              }`}
              title="詳細フィルター"
            >
              <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4a1 1 0 011-1h16a1 1 0 011 1v2.586a1 1 0 01-.293.707l-6.414 6.414a1 1 0 00-.293.707V17l-4 4v-6.586a1 1 0 00-.293-.707L3.293 7.293A1 1 0 013 6.586V4z" />
              </svg>
              <span className="hidden sm:inline">フィルター</span>
              {activeFilterCount > 0 && (
                <span className="inline-flex items-center justify-center min-w-4 h-4 px-1 rounded-full bg-blue-600 text-white text-[10px] font-bold leading-none">
                  {activeFilterCount}
                </span>
              )}
            </button>
            <button type="submit" aria-label="検索" className="btn btn-secondary btn-sm shrink-0 px-2.5 sm:px-3 min-w-10 min-h-10 sm:min-w-0 sm:min-h-0 w-10 sm:w-auto">
              <svg className="w-4 h-4 sm:hidden" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <span className="hidden sm:inline">検索</span>
            </button>
            {search && (
              <button type="button" onClick={clearSearch} aria-label="検索をクリア" className="btn btn-secondary btn-sm shrink-0 px-2.5 sm:px-3 min-w-10 min-h-10 sm:min-w-0 sm:min-h-0 w-10 sm:w-auto text-gray-500">
                <svg className="w-4 h-4 sm:hidden" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
                <span className="hidden sm:inline">クリア</span>
              </button>
            )}
          </div>

          {semanticStatus?.enabled && (
            <label className="flex items-center sm:items-start gap-2 min-h-10 sm:min-h-0 text-[13px] sm:text-xs text-gray-700 cursor-pointer select-none">
              <input
                type="checkbox" checked={semanticOn} className="sm:mt-0.5 w-4 h-4 shrink-0 rounded text-blue-600 border-gray-300 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1"
                onChange={e => { setSemanticOn(e.target.checked); try { localStorage.setItem(SEMANTIC_KEY, e.target.checked ? '1' : '0'); } catch {} }}
              />
              <span className="font-medium">意味検索</span>
            </label>
          )}
          {semanticDown && (
            <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">意味検索を一時的に使えません。言葉が一致したメールだけを表示しています。</p>
          )}

          {/* Advanced filters */}
          {showFilters && (
            <div className="bg-gray-50 border border-gray-200 rounded-xl p-3 space-y-2.5">
              {/* Row 1: From, To, CC */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-2">
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">送信者 (from:)</label>
                  <ContactSuggestInput value={filterFrom} onChange={setFilterFrom} placeholder="名前またはアドレス" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">宛先 (to:)</label>
                  <ContactSuggestInput value={filterTo} onChange={setFilterTo} placeholder="名前またはアドレス" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">CC (cc:)</label>
                  <ContactSuggestInput value={filterCc} onChange={setFilterCc} placeholder="名前またはアドレス" />
                </div>
              </div>
              {/* Row 2: BCC, Subject, Body */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-2">
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">BCC (bcc:)</label>
                  <input type="text" value={filterBcc} onChange={e => setFilterBcc(e.target.value)} placeholder="名前またはアドレス"
                    className="w-full px-3 py-2 sm:py-1.5 min-h-10 sm:min-h-0 text-base sm:text-sm border border-gray-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">件名 (subject:)</label>
                  <input type="text" value={filterSubject} onChange={e => setFilterSubject(e.target.value)} placeholder="件名キーワード"
                    className="w-full px-3 py-2 sm:py-1.5 min-h-10 sm:min-h-0 text-base sm:text-sm border border-gray-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">本文 (body:)</label>
                  <input type="text" value={filterBody} onChange={e => setFilterBody(e.target.value)} placeholder="本文キーワード"
                    className="w-full px-3 py-2 sm:py-1.5 min-h-10 sm:min-h-0 text-base sm:text-sm border border-gray-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white" />
                </div>
              </div>
              {/* Row 3: Mailbox, Status, Assigned */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-2">
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">メールボックス (mailbox:)</label>
                  <input type="text" value={filterMailbox} onChange={e => setFilterMailbox(e.target.value)} placeholder="メールボックス名"
                    className="w-full px-3 py-2 sm:py-1.5 min-h-10 sm:min-h-0 text-base sm:text-sm border border-gray-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">ステータス (status:)</label>
                  <select value={filterStatus} onChange={e => setFilterStatus(e.target.value)}
                    className="w-full px-3 py-2 sm:py-1.5 min-h-10 sm:min-h-0 text-base sm:text-sm border border-gray-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white">
                    <option value="">指定しない</option>
                    <option value="open">未対応</option>
                    <option value="in_progress">対応中</option>
                    <option value="done">完了</option>
                    <option value="waiting">保留</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">担当者 (assigned:)</label>
                  <input type="text" value={filterAssigned} onChange={e => setFilterAssigned(e.target.value)} placeholder="担当者名"
                    className="w-full px-3 py-2 sm:py-1.5 min-h-10 sm:min-h-0 text-base sm:text-sm border border-gray-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white" />
                </div>
              </div>
              {/* Row 4: Date range */}
              <div className="grid grid-cols-2 gap-2.5 sm:gap-2">
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">期間（開始）</label>
                  <input type="date" value={filterAfter} onChange={e => setFilterAfter(e.target.value)}
                    className="w-full px-3 py-2 sm:py-1.5 min-h-10 sm:min-h-0 text-base sm:text-sm border border-gray-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white" />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">期間（終了）</label>
                  <input type="date" value={filterBefore} onChange={e => setFilterBefore(e.target.value)}
                    className="w-full px-3 py-2 sm:py-1.5 min-h-10 sm:min-h-0 text-base sm:text-sm border border-gray-300 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-500 bg-white" />
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-gray-700 cursor-pointer min-h-10 sm:min-h-0 sm:py-0.5">
                <input type="checkbox" checked={filterAttachment} onChange={e => setFilterAttachment(e.target.checked)}
                  className="w-4 h-4 rounded-sm text-blue-600 border-gray-300" />
                添付ファイルあり
              </label>
              <div className="flex gap-2 pt-1 sm:hidden">
                <button type="button" onClick={() => setShowFilters(false)} className="btn btn-secondary flex-1 min-h-10">閉じる</button>
                <button type="submit" className="btn btn-primary flex-1 min-h-10">この条件で検索</button>
              </div>
            </div>
          )}

          {/* Active search chips */}
          {search && (
            <div className="flex flex-wrap gap-1.5 items-center">
              {parseSearchChips(search).map((chip, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => handleRemoveChip(chip.raw)}
                  aria-label={`${CHIP_PREFIX[chip.type]}${chip.value} を削除`}
                  title="クリックで条件を削除"
                  className={`inline-flex items-center gap-1 pl-2.5 pr-1.5 py-1.5 sm:py-0.5 min-h-10 sm:min-h-0 rounded-full text-xs font-medium border transition-colors hover:brightness-95 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 ${CHIP_STYLE[chip.type]}`}
                >
                  {CHIP_PREFIX[chip.type] && <span className="opacity-70 text-[10px]">{CHIP_PREFIX[chip.type]}</span>}
                  <span>{chip.value}</span>
                  <svg className="w-3 h-3 sm:w-2.5 sm:h-2.5 opacity-70" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              ))}
            </div>
          )}
        </form>
      </div>

      {/* Segment switcher — hidden while searching */}
      <div className={`flex bg-gray-100 rounded-xl p-1 gap-1 mb-4 ${isSearching ? 'hidden' : ''}`}>
        {/* 個人メール */}
        <button
          onClick={() => switchView('personal')}
          aria-pressed={mailboxView === 'personal'}
          className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 px-2 sm:px-4 rounded-lg text-sm font-semibold transition-all ${
            mailboxView === 'personal'
              ? 'bg-white shadow-xs text-gray-900'
              : 'text-gray-500 hover:text-gray-700'
          }`}
        >
          <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
          </svg>
          個人メール
          {personalUnread > 0 && (
            <span className="inline-flex items-center justify-center h-5 min-w-5 px-1.5 rounded-full bg-blue-600 text-white text-xs font-bold">
              {personalUnread}
            </span>
          )}
        </button>
        {/* 共有メール */}
        <button
          onClick={() => switchView('team')}
          aria-pressed={mailboxView === 'team'}
          className={`flex-1 flex items-center justify-center gap-1.5 py-2.5 px-2 sm:px-4 rounded-lg text-sm font-semibold transition-all ${
            mailboxView === 'team'
              ? 'bg-white shadow-xs text-gray-900'
              : 'text-gray-500 hover:text-gray-700'
          }`}
        >
          <svg className="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
          </svg>
          共有メール
          {teamUnread > 0 && (
            <span className="inline-flex items-center justify-center h-5 min-w-5 px-1.5 rounded-full bg-violet-600 text-white text-xs font-bold">
              {teamUnread}
            </span>
          )}
        </button>
      </div>

      {/* 共有メール: which mailboxes — a chip per shown mailbox (narrows the list), and the person's own choice of what is shown */}
      {mailboxView === 'team' && !isSearching && (teamView?.items.length ?? 0) > 1 && (
        <div className="mb-3 -mt-1 flex items-center gap-2" data-testid="team-mailbox-chips">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none" role="group" aria-label="表示するメールボックス">
            <button type="button" onClick={() => { setMailboxFilter(''); setCursorStack([]); }} aria-pressed={mailboxFilter === ''}
              className={`shrink-0 inline-flex items-center min-h-10 sm:min-h-0 rounded-full border px-3 py-2 sm:py-1 text-xs font-medium whitespace-nowrap ${mailboxFilter === '' ? 'border-violet-600 bg-violet-600 text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}>
              すべて{teamUnread > 0 && <span className="ml-1 opacity-80">{teamUnread}</span>}
            </button>
            {shownTeamMailboxes.map(m => (
              <button key={m.id} type="button" onClick={() => { setMailboxFilter(m.id); setCursorStack([]); }} aria-pressed={mailboxFilter === m.id}
                className={`flex shrink-0 items-center gap-1.5 min-h-10 sm:min-h-0 rounded-full border px-3 py-2 sm:py-1 text-xs font-medium whitespace-nowrap ${mailboxFilter === m.id ? 'border-violet-600 bg-violet-50 text-violet-800' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`}>
                {mailboxDot(m.id, m.name)}{m.name}{m.unread > 0 && <span className="rounded-full bg-violet-600 px-1.5 text-[10px] font-bold text-white">{m.unread}</span>}
              </button>
            ))}
          </div>
          <button type="button" className="shrink-0 inline-flex items-center justify-center min-h-10 sm:min-h-0 rounded-lg border border-gray-200 bg-white px-3 py-2 sm:py-1 text-xs text-gray-600 hover:bg-gray-50 whitespace-nowrap"
            onClick={() => { setPickerHidden(new Set((teamView?.items ?? []).filter(m => !m.shown).map(m => m.id))); setPickerError(''); setShowMailboxPicker(true); }}>
            表示を選ぶ
          </button>
        </div>
      )}

      {showMailboxPicker && (
        <div className="fixed inset-0 z-[90] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="mb-picker-title" onClick={() => setShowMailboxPicker(false)}>
          <div className="w-full max-w-md rounded-t-2xl bg-white p-5 shadow-xl sm:rounded-2xl" onClick={e => e.stopPropagation()}>
            <h2 id="mb-picker-title" className="text-base font-semibold text-gray-900">共有メールに表示するメールボックス</h2>
            <p className="mt-1 text-xs text-gray-500">チェックを外したメールボックスは、共有メールの一覧・未読の数に出ません（検索には出ます）。自分だけの設定です。</p>
            <ul className="mt-3 max-h-72 space-y-1 overflow-y-auto">
              {(teamView?.items ?? []).map(m => (
                <li key={m.id}>
                  <label className="flex items-center gap-2 rounded-lg px-2 py-3 sm:py-2 text-sm hover:bg-gray-50">
                    <input type="checkbox" className="h-5 w-5 sm:h-4 sm:w-4 shrink-0 rounded text-blue-600 border-gray-300" checked={!pickerHidden.has(m.id)}
                      onChange={e => setPickerHidden(prev => { const n = new Set(prev); if (e.target.checked) n.delete(m.id); else n.add(m.id); return n; })} />
                    {mailboxDot(m.id, m.name)}<span className="min-w-0 flex-1 truncate">{m.name}</span>
                    {m.unread > 0 && <span className="text-xs text-gray-500">未読 {m.unread}</span>}
                  </label>
                </li>
              ))}
            </ul>
            {pickerError && <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700">{pickerError}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="rounded-lg border border-gray-300 min-h-10 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50" onClick={() => setShowMailboxPicker(false)}>閉じる</button>
              <button type="button" className="rounded-lg bg-blue-600 min-h-10 px-5 py-2 text-sm font-medium text-white hover:bg-blue-700" onClick={async () => {
                const res = await fetch('/api/mailboxes/team-view', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ hidden: [...pickerHidden] }) });
                if (!res.ok) { setPickerError('少なくとも1つは表示してください'); return; }
                if (pickerHidden.has(mailboxFilter)) setMailboxFilter('');
                setCursorStack([]); setSelected(new Set());
                await mutateTeamView(); await mutateThreads(); refreshMail();
                setShowMailboxPicker(false);
              }}>保存</button>
            </div>
          </div>
        </div>
      )}

      {/* Tab bar — hidden while searching */}
      <div className={isSearching ? 'hidden' : ''}>
        <div className="flex flex-col-reverse gap-1.5 sm:flex-row sm:items-center sm:gap-0 sm:border-b sm:border-gray-200">
          <div className="relative min-w-0 flex-1 border-b border-gray-200 sm:border-b-0">
            <nav ref={tabsNavRef} onScroll={updateTabScroll} className="flex overflow-x-auto scrollbar-none" aria-label="メールのタブ">
              {currentTabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => switchTab(t.id)}
                  aria-current={tab === t.id ? 'page' : undefined}
                  data-active-tab={tab === t.id ? 'true' : undefined}
                  className={`shrink-0 px-3 sm:px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${
                    tab === t.id
                      ? 'border-blue-600 text-blue-600'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </nav>
            {tabScroll.left && <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-0 w-4 bg-linear-to-r from-gray-50 to-transparent sm:hidden" />}
            {tabScroll.right && <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 w-5 bg-linear-to-l from-gray-50 to-transparent sm:hidden" />}
          </div>
          {/* 時系列 / 重要度: one tap. On phones it sits above the tabs, on wide screens beside them. */}
          {!DATE_ONLY_TABS.includes(tab) ? (
            <div className="flex items-center justify-between gap-2 self-stretch sm:contents">
              <span className="pl-3 text-xs text-gray-500 sm:hidden">表示</span>
              <div role="group" aria-label="表示の切り替え" className="flex shrink-0 rounded-lg bg-gray-100 p-0.5 sm:ml-2">
                {([['time', '時系列'], ['importance', '重要度']] as const).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    data-testid={`view-${mode}`}
                    aria-pressed={viewMode === mode}
                    onClick={() => switchViewMode(mode)}
                    className={`inline-flex items-center justify-center rounded-md px-3 sm:px-2 min-h-10 sm:min-h-0 py-1.5 sm:py-1 text-xs font-medium whitespace-nowrap transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 ${
                      viewMode === mode ? 'bg-white text-gray-900 shadow-xs' : 'text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 self-stretch sm:hidden" title="このタブは時系列で表示されます">
              <span className="pl-3 text-xs text-gray-500">表示</span>
              <span className="inline-flex shrink-0 rounded-lg bg-gray-100 p-0.5">
                <span className="inline-flex items-center justify-center min-h-10 px-3 py-1.5 text-xs font-medium text-gray-500">時系列</span>
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Bulk action bar */}
      {selectionMode && tab === 'drafts' && (
        <div className="bg-amber-600 border-x border-amber-600">
          <div className="flex items-center gap-2 px-4 py-2.5">
            <input
              type="checkbox"
              aria-label="表示中の下書きをすべて選択"
              checked={selected.size === drafts.length && drafts.length > 0}
              ref={el => { if (el) el.indeterminate = selected.size > 0 && selected.size < drafts.length; }}
              onChange={() => {
                if (selected.size === drafts.length && drafts.length > 0) {
                  setSelected(new Set());
                } else {
                  setSelected(new Set(drafts.map(d => d.id)));
                }
              }}
              className="w-4 h-4 rounded-sm text-amber-600 border-gray-300 cursor-pointer shrink-0"
            />
            <span className="text-sm font-medium text-white">{selected.size} 件選択中</span>
            <div className="flex-1" />
            {confirmDeleteDrafts ? (
              <>
                <span className="hidden sm:inline text-sm text-white">{selected.size} 件を削除します。元に戻せません。</span>
                <button onClick={bulkDeleteDrafts} disabled={bulkLoading} className="inline-flex items-center justify-center min-h-10 sm:min-h-0 px-3 py-1.5 rounded-lg text-sm font-semibold bg-white text-red-600 hover:bg-red-50 disabled:opacity-50 transition-colors">
                  {bulkLoading ? '削除中…' : '削除する'}
                </button>
                <button onClick={() => setConfirmDeleteDrafts(false)} disabled={bulkLoading} className="inline-flex items-center justify-center min-h-10 sm:min-h-0 px-3 py-1.5 rounded-lg text-sm font-medium bg-amber-500 text-white hover:bg-amber-400 border border-white/30 transition-colors">
                  キャンセル
                </button>
              </>
            ) : (
              <>
                <button onClick={() => setConfirmDeleteDrafts(true)} disabled={bulkLoading} className="inline-flex items-center justify-center gap-1 min-h-10 sm:min-h-0 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-red-500/80 text-white hover:bg-red-500 border border-red-400/50 transition-colors disabled:opacity-50">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                  削除
                </button>
                <button onClick={() => { setSelected(new Set()); setConfirmDeleteDrafts(false); }} className="inline-flex items-center justify-center min-h-10 sm:min-h-0 px-2.5 py-1.5 rounded-lg text-xs font-medium text-white/90 hover:text-white hover:bg-white/10 transition-colors">解除</button>
              </>
            )}
          </div>
        </div>
      )}
      {selectionMode && tab !== 'drafts' && (
        <div className="bg-blue-600 border-x border-blue-600">
          {/* 常時表示行: チェックボックス + 件数 + [PC:アクション] + 閉じる */}
          <div className="flex items-center gap-2 px-4 py-2.5">
            <input
              type="checkbox"
              aria-label={isAllSelected ? 'すべての選択を解除' : '表示中のメールをすべて選択'}
              checked={selected.size === threads.length && threads.length > 0}
              ref={el => { if (el) el.indeterminate = !isAllSelected && selected.size > 0 && selected.size < threads.length; }}
              onChange={selectAll}
              className="w-4 h-4 rounded-sm border-white/50 cursor-pointer accent-white shrink-0"
            />
            <span className="text-sm font-semibold text-white whitespace-nowrap">
              {isAllSelected ? `全 ${totalCount} 件を選択中` : `${selected.size} 件選択`}
            </span>            <div className="flex-1" />

            {/* PC のみ表示するアクション群 */}
            {confirmDelete ? (
              <div className="hidden sm:flex items-center gap-2">
                <span className="text-sm text-white/90 font-medium">
                  {mailboxView === 'team' ? '全ユーザーから削除されます。' : `${selected.size} 件を削除します。`}元に戻せません。
                </span>
                <button onClick={bulkDelete} disabled={bulkLoading} className="px-3 py-1.5 rounded-lg text-sm font-semibold bg-white text-red-600 hover:bg-red-50 disabled:opacity-50 transition-colors">
                  {bulkLoading ? '削除中…' : '削除する'}
                </button>
                <button onClick={() => setConfirmDelete(false)} disabled={bulkLoading} className="px-3 py-1.5 rounded-lg text-sm font-medium bg-blue-500 text-white hover:bg-blue-400 border border-white/30 transition-colors">
                  キャンセル
                </button>
              </div>
            ) : (
              <div className="hidden sm:flex items-center gap-1.5">
                <button onClick={bulkMarkRead} disabled={bulkLoading} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/15 text-white hover:bg-white/25 border border-white/20 transition-colors disabled:opacity-50">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                  既読
                </button>
                <button onClick={bulkMarkUnread} disabled={bulkLoading} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-white/15 text-white hover:bg-white/25 border border-white/20 transition-colors disabled:opacity-50">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /><circle cx="17" cy="17" r="4" fill="currentColor" stroke="none" /></svg>
                  未読
                </button>
                {mailboxView === 'team' && (
                  <select defaultValue="" onChange={(e) => { if (e.target.value) { bulkSetStatus(e.target.value); e.target.value = ''; } }} disabled={bulkLoading} className="px-2 py-1.5 rounded-lg text-xs font-medium bg-white/15 text-white border border-white/20 cursor-pointer disabled:opacity-50 focus:outline-hidden" style={{ colorScheme: 'dark' }}>
                    <option value="" className="text-gray-900 bg-white">ステータス変更…</option>
                    <option value="open" className="text-gray-900 bg-white">未対応</option>
                    <option value="in_progress" className="text-gray-900 bg-white">対応中</option>
                    <option value="done" className="text-gray-900 bg-white">完了</option>
                  </select>
                )}
                {tab !== 'spam' && (
                  <ImportanceSelect onPick={bulkSetImportance} disabled={bulkLoading} className="px-2 py-1.5 max-w-36" placeholder="重要度…" />
                )}
                {tab !== 'spam' && (
                  <button onClick={bulkMarkSpam} disabled={bulkLoading} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-orange-500/80 text-white hover:bg-orange-500 border border-orange-400/50 transition-colors disabled:opacity-50">
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" /></svg>
                    迷惑メール
                  </button>
                )}
                {tab === 'spam' && (
                  <button onClick={bulkUnspam} disabled={bulkLoading} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-green-500/80 text-white hover:bg-green-500 border border-green-400/50 transition-colors disabled:opacity-50">
                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    迷惑でない
                  </button>
                )}
                <button onClick={() => setConfirmDelete(true)} disabled={bulkLoading} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-red-500/80 text-white hover:bg-red-500 border border-red-400/50 transition-colors disabled:opacity-50">
                  <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                  削除
                </button>
              </div>
            )}

            <button
              onClick={() => { setSelected(new Set()); setConfirmDelete(false); lastSelectedIndexRef.current = null; }}
              className="inline-flex items-center justify-center min-w-10 min-h-10 sm:min-w-0 sm:min-h-0 p-2.5 sm:p-1.5 rounded-lg text-white/80 hover:text-white hover:bg-white/15 transition-colors ml-1 shrink-0"
              title="選択解除" aria-label="選択を解除"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* モバイルのみ: アクション行（2段目）— アイコンのみで1行に収める */}
          {confirmDelete ? (
            <div className="flex items-center gap-2 px-4 pb-2.5 sm:hidden">
              <span className="flex-1 text-xs text-white/90 font-medium truncate">
                {mailboxView === 'team' ? '全員から削除。' : `${selected.size}件削除。`}元に戻せません。
              </span>
              <button onClick={bulkDelete} disabled={bulkLoading} className="shrink-0 inline-flex items-center justify-center min-h-10 px-3 py-2 rounded-lg text-xs font-semibold bg-white text-red-600 hover:bg-red-50 disabled:opacity-50 transition-colors">
                {bulkLoading ? '削除中…' : '削除する'}
              </button>
              <button onClick={() => setConfirmDelete(false)} disabled={bulkLoading} className="shrink-0 inline-flex items-center justify-center min-h-10 px-3 py-2 rounded-lg text-xs font-medium bg-blue-500 text-white hover:bg-blue-400 border border-white/30 transition-colors">
                戻る
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 px-4 pb-2.5 sm:hidden">
              <button onClick={bulkMarkRead} disabled={bulkLoading} title="既読にする" aria-label="既読にする" className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-white bg-white/15 hover:bg-white/25 border border-white/20 transition-colors disabled:opacity-50">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
              </button>
              <button onClick={bulkMarkUnread} disabled={bulkLoading} title="未読にする" aria-label="未読にする" className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-white bg-white/15 hover:bg-white/25 border border-white/20 transition-colors disabled:opacity-50 relative">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-blue-300 border border-blue-600" />
              </button>
              {mailboxView === 'team' && (
                <select aria-label="ステータスを変更" defaultValue="" onChange={(e) => { if (e.target.value) { bulkSetStatus(e.target.value); e.target.value = ''; } }} disabled={bulkLoading} className="w-16 min-h-10 px-1 py-2 rounded-lg text-xs font-medium bg-white/15 text-white border border-white/20 cursor-pointer disabled:opacity-50 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-white/70" style={{ colorScheme: 'dark' }}>
                  <option value="" className="text-gray-900 bg-white">状態</option>
                  <option value="open" className="text-gray-900 bg-white">未対応</option>
                  <option value="in_progress" className="text-gray-900 bg-white">対応中</option>
                  <option value="done" className="text-gray-900 bg-white">完了</option>
                </select>
              )}
              {tab !== 'spam' && (
                <ImportanceSelect onPick={bulkSetImportance} disabled={bulkLoading} className="w-20 px-2 min-h-10 py-2" placeholder="重要度" />
              )}
              <button onClick={() => setConfirmDelete(true)} disabled={bulkLoading} title="削除" aria-label="削除" className="inline-flex items-center justify-center w-10 h-10 rounded-lg text-white bg-red-500/80 hover:bg-red-500 border border-red-400/50 transition-colors disabled:opacity-50">
                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Thread / Draft rows */}
      <div ref={listRef} className="bg-white rounded-b-xl border-x border-b border-gray-200 overflow-hidden shadow-xs">
        {showSpinner ? (
          <div className="py-16 text-center">
            <div className="inline-block w-5 h-5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
            <p className="text-sm text-gray-500 mt-2">読み込み中…</p>
          </div>
        ) : tab === 'drafts' ? (
          drafts.length === 0 ? (
            <div className="py-16 text-center">
              <svg className="w-12 h-12 mx-auto mb-3 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" /></svg>
              <p className="text-gray-500 text-sm">下書きはありません</p>
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {drafts.map((d) => {
                const isDraftSelected = selected.has(d.id);
                return (
                <div
                  key={d.id}
                  onClick={() => {
                    if (selectionMode) { toggleSelect(d.id, drafts.indexOf(d)); return; }
                    if (d.thread_id) {
                      router.push(`/threads/${d.thread_id}?draft=${d.id}`);
                    } else {
                      setOpenDraftId(d.id); setShowCompose(true);
                    }
                  }}
                  className={`group cursor-pointer transition-colors select-none ${isDraftSelected ? 'bg-amber-50' : 'hover:bg-amber-50/40'}`}
                >
                  {/* ── モバイルレイアウト (< sm) ── */}
                  <div className="flex items-start gap-3 px-4 py-3 sm:hidden">
                    <div
                      onClick={(e) => { e.stopPropagation(); toggleSelect(d.id, drafts.indexOf(d)); }}
                      className={`shrink-0 w-10 h-10 rounded-full flex items-center justify-center cursor-pointer transition-all mt-0.5 ${
                        isDraftSelected ? 'bg-amber-500 text-white' : 'bg-amber-100 text-amber-600 hover:bg-amber-200'
                      }`}
                    >
                      {isDraftSelected ? (
                        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                        </svg>
                      ) : (
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                        </svg>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="flex-1 min-w-0 truncate text-sm text-gray-600">
                          {d.to_raw ? `To: ${d.to_raw.split(/[,;\s]+/)[0]}` : '(宛先なし)'}
                        </span>
                        <span className="shrink-0 text-xs tabular-nums text-gray-500">{formatDate(d.updated_at)}</span>
                      </div>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <span className="flex-1 min-w-0 truncate text-sm text-amber-700 font-medium">
                          {d.thread?.subject ? `Re: ${d.thread.subject}` : d.subject || '(件名なし)'}
                        </span>
                        {d._count?.attachments > 0 && <AttachmentClip />}
                        {d.is_shared && (
                          <span className="shrink-0 text-xs px-1.5 py-0.5 rounded-sm bg-indigo-50 text-indigo-600 font-medium">共有</span>
                        )}
                      </div>
                    </div>
                    {!selectionMode && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); confirmDeleteDraft(d); }}
                        aria-label="下書きを削除"
                        title="削除"
                        className="shrink-0 -my-1 -mr-1 inline-flex items-center justify-center w-10 h-10 rounded-lg text-gray-500 hover:text-red-600 hover:bg-red-50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-red-500"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    )}
                  </div>

                  {/* ── PCレイアウト (sm+) — 変更前のレイアウト ── */}
                  <div className="hidden sm:flex items-center gap-3 px-4 py-3">
                    <div className="shrink-0 w-5 flex items-center justify-center">
                      <input
                        type="checkbox"
                        checked={isDraftSelected}
                        onChange={() => {}}
                        onClick={(e) => { e.stopPropagation(); toggleSelect(d.id, drafts.indexOf(d)); }}
                        aria-label={`${d.thread?.subject ? `Re: ${d.thread.subject}` : d.subject || '(件名なし)'} を選択`}
                        className={`w-4 h-4 rounded-sm text-amber-600 border-gray-300 cursor-pointer transition-opacity focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1 ${selectionMode || isDraftSelected ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto'}`}
                      />
                    </div>
                    <div className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center bg-amber-100 text-amber-600">
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                      </svg>
                    </div>
                    <div className="shrink-0 w-32 truncate text-sm text-gray-600">
                      {d.to_raw ? `To: ${d.to_raw.split(/[,;\s]+/)[0]}` : '(宛先なし)'}
                    </div>
                    <div className="flex-1 min-w-0 flex items-center gap-2">
                      <span className="truncate text-sm text-amber-700 font-medium">{d.thread?.subject ? `Re: ${d.thread.subject}` : d.subject || '(件名なし)'}</span>
                      {d._count?.attachments > 0 && <AttachmentClip />}
                      {d.is_shared && (
                        <span className="shrink-0 text-xs px-1.5 py-0.5 rounded-sm bg-indigo-50 text-indigo-600 font-medium">共有下書き</span>
                      )}
                      {d.mailbox && d.mailbox.type === 'team' && (
                        <span className="shrink-0 text-xs px-1.5 py-0.5 rounded-sm bg-indigo-50 text-indigo-600 font-medium">チーム</span>
                      )}
                    </div>
                    {d.is_shared && (
                      <div className="shrink-0 hidden lg:block w-20 truncate text-xs text-gray-500 text-right">{d.user.name}</div>
                    )}
                    <div className="shrink-0 hidden md:block">
                      {d.mailbox && <span className="text-xs text-gray-500">{d.mailbox.display_name}</span>}
                    </div>
                    {!selectionMode && (
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); confirmDeleteDraft(d); }}
                        className="shrink-0 p-2 rounded-lg text-gray-500 hover:text-red-600 hover:bg-red-50 opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto focus-visible:opacity-100 focus-visible:pointer-events-auto focus:outline-hidden focus-visible:ring-2 focus-visible:ring-red-500 transition-all"
                        title="削除"
                        aria-label="下書きを削除"
                      >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                        </svg>
                      </button>
                    )}
                    <div className="shrink-0 text-xs tabular-nums w-14 text-right text-gray-500">{formatDate(d.updated_at)}</div>
                  </div>
                </div>
                );
              })}
            </div>
          )
        ) : importanceMode ? (
          <ImportancePanels
            panels={panels}
            collapsed={collapsed}
            onToggle={togglePanel}
            onMore={showMore}
            renderRow={(t, index) => {
              const reason = importanceReasonLabel(t.importance_reason);
              return (
                <ThreadRow
                  key={t.id}
                  t={t}
                  index={index}
                  isSelected={selected.has(t.id)}
                  selectionMode={selectionMode}
                  isSearching={false}
                  onRowClick={handleRowClick}
                  onCheckboxClick={handleCheckboxClick}
                  title={reason ? (t.importance_reason === 'manual' ? reason : `自動判定: ${reason}`) : undefined}
                />
              );
            }}
          />
        ) : threads.length === 0 ? (
          <div className="py-16 px-4 text-center">
            <svg className="w-12 h-12 mx-auto mb-3 text-gray-300" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
            <p className="text-gray-500 text-sm">{emptyTitle}</p>
            {isSearching ? (
              <>
                <p className="mt-1 text-xs text-gray-500">検索条件を変えるか、検索をクリアしてお試しください。</p>
                <button onClick={clearSearch} className="mt-4 btn btn-secondary min-h-10 sm:min-h-0">
                  検索をクリア
                </button>
              </>
            ) : tab === 'unread' ? (
              <button onClick={() => switchTab('')} className="mt-4 btn btn-secondary min-h-10 sm:min-h-0">
                すべてのメールを見る
              </button>
            ) : null}
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {selected.size === threads.length && totalCount > threads.length && (
              <div className="bg-blue-50/80 px-4 py-2 text-center text-sm border-b border-blue-100">
                {isAllSelected ? (
                  <p className="text-gray-700">
                    このビューの全 {totalCount} 件のスレッドが選択されています。
                    <button onClick={() => { setIsAllSelected(false); setSelected(new Set()); }} className="ml-2 text-blue-600 font-medium hover:underline">
                      選択を解除
                    </button>
                  </p>
                ) : (
                  <p className="text-gray-700">
                    このページの {threads.length} 件のスレッドが選択されています。
                    <button onClick={() => setIsAllSelected(true)} className="ml-2 text-blue-600 font-medium hover:underline">
                      このビューの全 {totalCount} 件のスレッドを選択
                    </button>
                  </p>
                )}
              </div>
            )}
            {threads.map((t, index) => (
              <ThreadRow
                key={t.id}
                t={t}
                index={index}
                isSelected={selected.has(t.id)}
                selectionMode={selectionMode}
                isSearching={isSearching}
                onRowClick={handleRowClick}
                onCheckboxClick={handleCheckboxClick}
                before={index === firstSemanticIndex ? <SemanticDivider /> : null}
              />
            ))}
          </div>
        )}
      </div>

      {!showSpinner && tab === 'drafts' && drafts.length > 0 && (
        <p className="text-xs text-gray-500 text-right pt-2">{drafts.length} 件</p>
      )}
      {!showSpinner && tab !== 'drafts' && !importanceMode && threads.length > 0 && (
        <div className="pt-2 flex items-center justify-between">
          <p className="text-xs text-gray-500">
            {(() => {
              const start = cursorStack.length * 50 + 1;
              const end = cursorStack.length * 50 + threads.length;
              return search ? `${start}〜${end} 件ヒット` : `${start}〜${end} 件`;
            })()}
          </p>
          <div className="flex items-center gap-2">
            {cursorStack.length > 0 && (
              <button
                onClick={() => {
                  setCursorStack(prev => prev.slice(0, -1));
                }}
                disabled={threadsValidating}
                className="btn btn-secondary btn-sm text-xs disabled:opacity-50 gap-1 min-h-10 sm:min-h-0"
              >
                ← 前へ
              </button>
            )}
            {nextCursor && (
              <button
                onClick={() => {
                  setCursorStack(prev => [...prev, nextCursor!]);
                }}
                disabled={threadsValidating}
                className="btn btn-secondary btn-sm text-xs disabled:opacity-50 gap-1 min-h-10 sm:min-h-0"
              >
                次へ →
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function ThreadsPage() {
  return (
    <Suspense fallback={
      <div className="py-16 text-center text-sm text-gray-500">読み込み中…</div>
    }>
      <ThreadList />
    </Suspense>
  );
}
