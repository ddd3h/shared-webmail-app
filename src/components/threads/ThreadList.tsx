'use client';
import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import useSWR from 'swr';
import { useRouter, useSearchParams, useSelectedLayoutSegment } from 'next/navigation';
import { useSplitView } from '@/hooks/useMediaQuery';
import { UNREAD_KEY, refreshMail } from '@/lib/unread-client';
import { importanceReasonLabel, type ImportanceLevel } from '@/lib/importance';
import { AlertDialog, ConfirmDialog } from '@/components/ui/Dialog';
import Icon from '@/components/ui/Icon';
import Menu, { MenuItem } from '@/components/ui/Menu';
import Segmented from '@/components/ui/Segmented';
import BulkBar, { BulkButton, BulkImportance, BulkStatus } from './BulkBar';
import ComposeModal from './ComposeModal';
import DraftRow, { type DraftItem } from './DraftRow';
import ImportancePanels, { DEFAULT_COLLAPSED, PANEL_MAX, PANEL_STEP, visibleImportanceRows, type Collapsed, type Panels } from './ImportancePanels';
import KeepPlace from './KeepPlace';
import MailboxMenu, { type TeamMailbox } from './MailboxMenu';
import SearchBar from './SearchBar';
import ThreadRow, { SemanticDivider, type Thread } from './ThreadRow';
import { MAIL_CHANGED, type MailListApi } from './mail-list-context';

type View = 'personal' | 'team';
type Tab = { id: string; label: string };

// Tabs with `more` are behind 「その他」, so the row fits beside the open mail and on a phone
const PERSONAL_TABS: Tab[] = [
  { id: '', label: 'すべて' },
  { id: 'unread', label: '未読' },
  { id: 'sent', label: '送信済み' },
  { id: 'drafts', label: '下書き' },
  { id: 'spam', label: '迷惑メール' },
];
const TEAM_TABS: Tab[] = [
  { id: '', label: 'すべて' },
  { id: 'unread', label: '未読' },
  { id: 'mine', label: '自分の担当' },
  { id: 'open', label: '未対応' },
  { id: 'in_progress', label: '対応中' },
];
const TEAM_MORE_TABS: Tab[] = PERSONAL_TABS.slice(2);

const SEMANTIC_KEY = 'threads-search-semantic';
// 重要度モード: the list's view (時系列 / 重要度) and which panels are folded, kept on this device
const VIEW_MODE_KEY = 'threads.view';
const PANELS_COLLAPSED_KEY = 'threads.importance.collapsed';
// the tab to come back to when the page is loaded again on an open mail
const TAB_KEY = 'threads-tab';
// the tabs that stay in date order: sent mail, drafts and spam are not sorted by importance
const DATE_ONLY_TABS = ['sent', 'drafts', 'spam'];
const START_LIMITS: Record<ImportanceLevel, number> = { high: PANEL_STEP, normal: PANEL_STEP, low: PANEL_STEP };

const EMPTY_TEXT: Record<string, string> = {
  unread: '未読のメールはありません', sent: '送信済みのメールはありません', spam: '迷惑メールはありません', mine: '担当のメールはありません', drafts: '下書きはありません',
};

function readCollapsed(): Collapsed {
  try {
    const v = JSON.parse(localStorage.getItem(PANELS_COLLAPSED_KEY) || 'null');
    if (v && typeof v === 'object') return { high: !!v.high, normal: !!v.normal, low: !!v.low };
  } catch {}
  return DEFAULT_COLLAPSED;
}

const fetcher = (url: string) => fetch(url, { cache: 'no-store' }).then(r => r.json());

const VIEW_COOKIE = 'mailbox_view';
const VIEW_COOKIE_MAX_AGE = 365 * 24 * 3600; // 1 year

function getViewCookie(): View {
  if (typeof document === 'undefined') return 'personal';
  const m = document.cookie.match(/(?:^|;\s*)mailbox_view=([^;]+)/);
  return m?.[1] === 'team' ? 'team' : 'personal';
}

function setViewCookie(view: View) {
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

/** The server's rows, and in their place by date the ones that were just opened and are no longer unread */
function withKept(items: Thread[], kept: Thread[]): Thread[] {
  const missing = kept.filter(k => !items.some(t => t.id === k.id));
  if (missing.length === 0) return items;
  return [...items, ...missing].sort((a, b) => new Date(b.last).getTime() - new Date(a.last).getTime());
}

const PILL = 'flex min-h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 text-[0.8125rem] max-[379px]:px-1.5 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark md:min-h-7';
const PILL_ON = 'bg-soft font-semibold text-ink';
const PILL_OFF = 'text-ink-2 hover:bg-soft hover:text-ink';

const Empty = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className="px-4 py-16 text-center">
    <Icon name="mail" className="mx-auto mb-3 h-8 w-8 text-edge" strokeWidth={1.3} />
    <p className="text-sm text-ink-3">{title}</p>
    {children}
  </div>
);

export default function ThreadList({ api }: { api: RefObject<MailListApi | null> }) {
  const openId = useSelectedLayoutSegment(); // the mail in /threads/<id>
  const split = useSplitView();
  const wide = !openId; // no mail open: the list has the whole window
  const [initialized, setInitialized] = useState(false);
  const [showSpinner, setShowSpinner] = useState(false);
  const [mailboxView, setMailboxView] = useState<View>('personal');
  const [tab, setTab] = useState('unread');
  const [search, setSearch] = useState('');
  // phone: the search field stays folded away until the magnifier is tapped (it also opens by itself while a search is active)
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchFocus, setSearchFocus] = useState(0);
  // a new number starts the search field over: what was typed and not sent belongs to the list that was left
  const [searchEpoch, setSearchEpoch] = useState(0);
  // 意味検索: offered only when the server has an embedding service; the choice is remembered in this browser
  const { data: semanticStatus } = useSWR<{ enabled: boolean }>('/api/search/semantic', fetcher);
  const [semanticOn, setSemanticOn] = useState(true);
  const semanticSearch = !!semanticStatus?.enabled && semanticOn;
  const [viewMode, setViewMode] = useState<'time' | 'importance'>('time');
  const [panelLimit, setPanelLimit] = useState<Record<ImportanceLevel, number>>(START_LIMITS);
  const [collapsed, setCollapsed] = useState<Collapsed>(DEFAULT_COLLAPSED);
  // 共有メール: the mailbox the list is narrowed to ('' = every shown one)
  const [mailboxFilter, setMailboxFilter] = useState('');
  const { data: teamView, mutate: mutateTeamView } = useSWR<{ items: TeamMailbox[] }>(mailboxView === 'team' ? '/api/mailboxes/team-view' : null, fetcher, { refreshInterval: 30_000 });
  const [compose, setCompose] = useState<{ draftId?: string; to?: string[]; subject?: string } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [isAllSelected, setIsAllSelected] = useState(false);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [question, setQuestion] = useState<{ title: string; message: string; confirmLabel: string; tone?: 'danger'; onConfirm: () => void } | null>(null);
  const [notice, setNotice] = useState<{ title: string; message: string } | null>(null);
  const [cursorStack, setCursorStack] = useState<Array<{ last: string; id: string }>>([]);
  const [syncing, setSyncing] = useState(false);
  // Mail opened from 「未読」 is read at once, so the server no longer lists it. The row stays (now read) until the list is changed:
  // a list that loses the row under the pointer at every click cannot be worked through.
  const [kept, setKept] = useState<Thread[]>([]);
  const searchParams = useSearchParams();
  const router = useRouter();
  const listRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLElement>(null);
  const lastSelectedIndexRef = useRef<number | null>(null);
  const pageScroll = useRef(0);
  const touched = useRef(false);

  // ---- what the list shows ----
  const currentCursor = cursorStack[cursorStack.length - 1];
  const isSearching = search.trim().length > 0;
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

  const { data: threadResult, isValidating: threadsValidating, mutate: mutateThreads } = useSWR(threadsKey, fetcher);
  const { data: searchPersonalResult, isValidating: searchPersonalValidating } = useSWR(searchPersonalKey, fetcher);
  const { data: searchTeamResult, isValidating: searchTeamValidating } = useSWR(searchTeamKey, fetcher);
  const { data: draftResult, isValidating: draftsValidating, mutate: mutateDrafts } = useSWR(initialized && tab === 'drafts' ? '/api/drafts' : null, fetcher);
  const { data: unreadResult } = useSWR(initialized ? UNREAD_KEY : null, fetcher);
  const highPanel = usePanelData(panelKey('high'), panelBase('high'));
  const normalPanel = usePanelData(panelKey('normal'), panelBase('normal'));
  const lowPanel = usePanelData(panelKey('low'), panelBase('low'));
  const panelOf = (r: typeof highPanel, level: ImportanceLevel) => {
    const loadedItems = (r.data?.items || []) as Thread[];
    const items = withKept(loadedItems, kept.filter(k => (k.importance ?? 'normal') === level));
    return {
      items,
      total: ((r.data?.totalCount || 0) as number) + items.length - loadedItems.length,
      loaded: !!r.data,
      loadingMore: r.isValidating && loadedItems.length < panelLimit[level],
    };
  };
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
      : withKept(threadResult?.items || [], kept);
  const firstSemanticIndex = threads.findIndex(t => t.match === 'semantic');
  const semanticDown = isSearching && semanticSearch && (searchPersonalResult?.semantic?.used === false || searchTeamResult?.semantic?.used === false);
  const drafts: DraftItem[] = draftResult?.drafts || [];
  const nextCursor: { last: string; id: string } | null = (!isSearching && threadResult?.nextCursor) || null;
  const personalUnread: number = unreadResult?.personal || 0;
  const teamUnread: number = unreadResult?.team || 0;
  const totalCount: number = isSearching
    ? (searchPersonalResult?.totalCount || 0) + (searchTeamResult?.totalCount || 0)
    : importanceMode
      ? panels.high.total + panels.normal.total + panels.low.total
      : threadResult?.totalCount || 0;
  const selectionMode = selected.size > 0;
  const mainTabs = mailboxView === 'personal' ? PERSONAL_TABS : TEAM_TABS;
  const moreTabs = mailboxView === 'personal' ? [] : TEAM_MORE_TABS;
  const moreTab = moreTabs.find(t => t.id === tab);

  const isLoading = (tab !== 'drafts' && !isSearching && !threadResult && threadsValidating) ||
                    (isSearching && (searchPersonalValidating || searchTeamValidating) && !searchPersonalResult && !searchTeamResult) ||
                    (tab === 'drafts' && !draftResult && draftsValidating) ||
                    (importanceMode && (!highPanel.data || !normalPanel.data || !lowPanel.data));

  useEffect(() => {
    if (!isLoading) { setShowSpinner(false); return; }
    const timer = setTimeout(() => setShowSpinner(true), 200);
    return () => clearTimeout(timer);
  }, [isLoading]);

  // ---- where it starts: the last view of this browser, then whatever the address says ----
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; // coming back to a page that was kept: as it was left
    started.current = true;
    setMailboxView(getViewCookie());
    try {
      const saved = sessionStorage.getItem(TAB_KEY);
      if (saved !== null) setTab(saved);
      if (localStorage.getItem(VIEW_MODE_KEY) === 'importance') setViewMode('importance');
      if (localStorage.getItem(SEMANTIC_KEY) === '0') setSemanticOn(false);
      setCollapsed(readCollapsed());
    } catch {}
    setInitialized(true);
  }, []);

  useEffect(() => {
    if (openId) return; // on /threads/<id> the query is about that mail
    try { sessionStorage.removeItem(TAB_KEY); } catch {}
    const view = searchParams.get('view');
    if (view === 'personal' || view === 'team') { setViewCookie(view); setMailboxView(view); setMailboxFilter(''); }
    const urlTab = searchParams.get('tab');
    if (urlTab !== null) { setTab(urlTab === 'all' ? '' : urlTab); setCursorStack([]); }
    const q = searchParams.get('q');
    if (q) { setSearch(q); setTab(''); setCursorStack([]); }
    const to = searchParams.get('compose');
    if (to) {
      const name = searchParams.get('name');
      setCompose({ to: [name ? `${name} <${to}>` : to], subject: searchParams.get('subject') ?? undefined });
      const rest = new URLSearchParams(searchParams.toString());
      for (const key of ['compose', 'name', 'subject']) rest.delete(key);
      router.replace(`/threads${rest.size ? `?${rest}` : ''}`);
    }
  }, [searchParams, openId, router]);

  // ---- the open mail and the list ----
  useImperativeHandle(api, () => ({
    next: id => {
      const i = threads.findIndex(t => t.id === id);
      return i < 0 ? null : (threads[i + 1] ?? threads[i - 1])?.id ?? null;
    },
    patch: (id, change) => setKept(prev => (change ? prev.map(t => (t.id === id ? { ...t, ...change } : t)) : prev.filter(t => t.id !== id))),
    reveal: view => {
      if (touched.current) return;
      touched.current = true;
      setMailboxView(view);
      setTab('');
    },
  }));

  // Narrow screens: the list and the mail take turns. Coming back, the list is where it was left.
  useLayoutEffect(() => {
    if (openId) return;
    setKept([]);
    const y = pageScroll.current;
    if (split || !y) return;
    pageScroll.current = 0;
    const frame = requestAnimationFrame(() => window.scrollTo(0, y));
    return () => cancelAnimationFrame(frame);
  }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps

  // the chosen tab stays in view (the row scrolls sideways on phones)
  useEffect(() => {
    const row = tabsRef.current;
    const active = row?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!row || !active || row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft = active.offsetLeft - (row.clientWidth - active.offsetWidth) / 2;
  }, [tab, mailboxView, isSearching, initialized]);

  // ---- changing what is shown ----
  // A shorter list would make the browser clamp the scroll position after the change and pull the top of the list around.
  // Start the new list at the top instead.
  function startOver() {
    listRef.current?.scrollTo(0, 0);
    if (!split) window.scrollTo(0, 0);
    touched.current = true;
    setKept([]);
    setCursorStack([]);
    setPanelLimit(START_LIMITS);
    setSelected(new Set());
    setIsAllSelected(false);
    lastSelectedIndexRef.current = null;
  }

  function clearSearch() {
    startOver();
    setSearch('');
    setSearchEpoch(n => n + 1);
  }

  function runSearch(q: string) {
    if (!q) { clearSearch(); return; }
    startOver();
    setTab('');
    setSearch(q);
  }

  function switchView(view: View) {
    clearSearch();
    setViewCookie(view);
    setMailboxView(view);
    setMailboxFilter('');
    setTab('unread');
  }

  function switchTab(next: string) {
    clearSearch();
    setTab(next);
  }

  function switchViewMode(mode: 'time' | 'importance') {
    if (mode === viewMode) return;
    startOver();
    setViewMode(mode);
    try { localStorage.setItem(VIEW_MODE_KEY, mode); } catch {}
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

  async function sync() {
    if (syncing) return;
    setSyncing(true);
    try {
      const boxes: { id: string }[] = await fetch('/api/mailboxes?mine=1', { cache: 'no-store' }).then(r => r.json()).catch(() => []);
      await Promise.allSettled(boxes.map(mb => fetch(`/api/mailboxes/${mb.id}/resync`, { method: 'POST' })));
    } catch {}
    setKept([]);
    if (tab === 'drafts') await mutateDrafts(); else await refreshMail();
    setSyncing(false);
  }

  // ---- choosing rows ----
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
    const ids = threads.slice(Math.min(from, toIndex), Math.max(from, toIndex) + 1).map(t => t.id);
    setIsAllSelected(false);
    setSelected(prev => new Set([...prev, ...ids]));
    lastSelectedIndexRef.current = toIndex;
    return true;
  }

  function clearSelection() {
    setSelected(new Set());
    setIsAllSelected(false);
    lastSelectedIndexRef.current = null;
  }

  function selectAll() {
    if (selected.size === threads.length && threads.length > 0) { clearSelection(); return; }
    setSelected(new Set(threads.map(t => t.id)));
    setIsAllSelected(false);
  }

  function handleRowClick(e: MouseEvent, id: string, index: number) {
    if (selectionMode) {
      if (e.shiftKey && rangeSelect(index)) return;
      toggleSelect(id, index);
      return;
    }
    touched.current = true;
    if (id === openId) return;
    pageScroll.current = window.scrollY;
    try { sessionStorage.setItem(TAB_KEY, tab); } catch {}
    if (tab === 'unread' && !isSearching) {
      const t = threads[index];
      setKept(prev => [...prev.filter(k => k.id !== id), { ...t, unread_count: 0 }]);
    }
    const back = isSearching ? `?q=${encodeURIComponent(search)}` : '';
    router.push(`/threads/${id}${back ? `?back=${encodeURIComponent(back)}` : ''}`);
  }

  function handleCheckboxClick(e: MouseEvent, id: string, index: number) {
    e.stopPropagation();
    if (e.shiftKey && lastSelectedIndexRef.current !== null) rangeSelect(index);
    else toggleSelect(id, index);
  }

  // ---- doing something with the chosen rows ----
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
        body: JSON.stringify({ action, ids: isAllSelected ? undefined : [...selected], all: isAllSelected, filters, validate_only: true })
      });
      const vdata = await vres.json();
      if (vdata.error === 'approval_required_warning') {
        setQuestion({ title: '大量削除の承認リクエスト', message: vdata.message, confirmLabel: 'リクエスト', onConfirm: () => executeBulkAction(action, filters, extra) });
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
    if (data.message) setNotice({ title: data.ok ? '完了' : 'リクエスト完了', message: data.message });

    const aboutOpenMail = !!openId && (isAllSelected || selected.has(openId));
    clearSelection();
    setKept([]);
    setBulkLoading(false);
    refreshMail(); // the list and the unread counts
    if (aboutOpenMail && data.ok) {
      if (['delete', 'spam', 'unspam'].includes(action)) router.replace('/threads');
      else window.dispatchEvent(new Event(MAIL_CHANGED));
    }
  }

  async function bulkDeleteDrafts() {
    setBulkLoading(true);
    await Promise.all([...selected].map(id => fetch(`/api/drafts/${id}`, { method: 'DELETE' })));
    clearSelection();
    setBulkLoading(false);
    mutateDrafts();
  }

  const askDeleteDraft = (d: DraftItem) => setQuestion({
    title: '下書きを削除', message: 'この下書きを削除しますか？元に戻せません。', confirmLabel: '削除する', tone: 'danger',
    onConfirm: () => { void fetch(`/api/drafts/${d.id}`, { method: 'DELETE' }).then(() => mutateDrafts()); },
  });

  const row = (t: Thread, index: number) => {
    const reason = importanceMode ? importanceReasonLabel(t.importance_reason ?? null) : null;
    return (
      <ThreadRow
        key={t.id} t={t} index={index} wide={wide} isSelected={selected.has(t.id)} isOpen={t.id === openId} selectionMode={selectionMode} isSearching={isSearching}
        showMailbox={!mailboxFilter && (teamView?.items.filter(m => m.shown).length ?? 0) > 1}
        onRowClick={handleRowClick} onCheckboxClick={handleCheckboxClick}
        before={index === firstSemanticIndex ? <SemanticDivider /> : null}
        title={reason ? (t.importance_reason === 'manual' ? reason : `自動判定: ${reason}`) : undefined}
      />
    );
  };

  const newMail = (className: string) => (
    <button type="button" onClick={() => setCompose({})} title="新規メール作成" aria-label="新規メール作成" className={`btn btn-primary shrink-0 ${className}`}>
      <Icon name="pen" className="h-4 w-4" />新規
    </button>
  );

  return (
    <>
      {/* outside the list, which a phone hides while a mail is open: a mail being written (and minimized) stays */}
      {compose && (
        <ComposeModal onClose={() => setCompose(null)} onSent={() => { refreshMail(); }} initialDraftId={compose.draftId} initialTo={compose.to} initialSubject={compose.subject} />
      )}
      {question && <ConfirmDialog {...question} onClose={() => setQuestion(null)} />}
      {notice && <AlertDialog {...notice} onClose={() => setNotice(null)} />}

      <section aria-label="メールの一覧" data-testid="mail-list"
        className={`min-w-0 flex-col split:sticky split:top-0 split:h-dvh split:shrink-0 ${wide ? 'flex split:w-full' : 'hidden split:flex split:w-96 split:border-r split:border-line'}`}>
        <KeepPlace box={listRef} openId={openId} active={split} watch={`${openId}/${kept.length}`} />
        {/* the whole window: the kind of mail, the search and 新規 on one line, the tabs and the order on the next */}
        <div className={`flex flex-col gap-2 border-b border-line px-4 pb-1.5 pt-3 md:px-3.5 ${wide ? 'lg:grid lg:grid-cols-[17.5rem_minmax(0,1fr)_auto] lg:items-center lg:gap-x-3' : ''}`}>
          <div className="flex items-center gap-2 md:sr-only">
            <h1 className="flex-1 text-xl font-bold text-ink">メール</h1>
            <button type="button" aria-expanded={searchOpen || isSearching} aria-label="検索を開く"
              onClick={() => { if (!isSearching) setSearchOpen(v => !v); setSearchFocus(n => n + 1); }}
              className={`grid h-10 w-10 place-items-center rounded-lg focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:hidden ${searchOpen || isSearching ? 'bg-soft text-ink' : 'text-ink-2'}`}>
              <Icon name="search" strokeWidth={1.8} />
            </button>
            {newMail('md:hidden')}
          </div>

          <div className={`flex items-center gap-2 ${wide ? 'lg:contents' : ''}`}>
            {isSearching ? (
              <p className="min-w-0 flex-1 text-sm font-semibold text-ink">検索結果{!isLoading && <span className="ml-1.5 font-normal text-ink-3">{totalCount} 件</span>}</p>
            ) : (
              <Segmented<View>
                label="メールの種類" className="min-w-0 flex-1" value={mailboxView} onChange={switchView}
                options={[
                  { k: 'personal', l: <>個人メール{personalUnread > 0 && <span data-testid="unread-personal" className="text-xs tabular-nums">{personalUnread}</span>}</> },
                  { k: 'team', l: <>共有メール{teamUnread > 0 && <span data-testid="unread-team" className="text-xs tabular-nums">{teamUnread}</span>}</> },
                ]}
              />
            )}
            {newMail(`max-md:hidden ${wide ? 'lg:order-2' : ''}`)}
          </div>

          <div className={`${searchOpen || isSearching ? '' : 'max-md:hidden'} ${wide ? 'lg:order-1 lg:max-w-2xl' : ''}`}>
            <SearchBar
              key={searchEpoch} query={search} onSearch={runSearch} onClear={clearSearch} focusKey={searchFocus}
              semantic={semanticStatus?.enabled ? { on: semanticOn, down: semanticDown, onChange: on => { setSemanticOn(on); try { localStorage.setItem(SEMANTIC_KEY, on ? '1' : '0'); } catch {} } } : undefined}
            />
          </div>

          {!isSearching && (
            <div className={`flex flex-col gap-2 ${wide ? 'lg:order-3 lg:col-span-3 lg:flex-row lg:items-center' : ''}`}>
              <div className="-mx-1.5 flex items-center">
                <nav ref={tabsRef} aria-label="メールのタブ" className="flex min-w-0 overflow-x-auto scrollbar-none">
                  {mainTabs.map(t => (
                    <button key={t.id} type="button" onClick={() => switchTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} className={`${PILL} ${tab === t.id ? PILL_ON : PILL_OFF}`}>{t.label}</button>
                  ))}
                </nav>
                {moreTabs.length > 0 && (
                  <Menu align="right" title="送信済み・下書き・迷惑メール" className={`${PILL} ${moreTab ? PILL_ON : PILL_OFF}`}
                    button={<>{moreTab?.label ?? 'その他'}<Icon name="down" className="h-3 w-3" strokeWidth={2} /></>}>
                    {moreTabs.map(t => <MenuItem key={t.id} selected={tab === t.id} onClick={() => switchTab(t.id)}>{t.label}</MenuItem>)}
                  </Menu>
                )}
              </div>
              <div className={`-mx-1.5 flex items-center ${wide ? 'lg:min-w-0 lg:flex-1' : ''}`}>
                {mailboxView === 'team' && (teamView?.items.length ?? 0) > 1 && (
                  <MailboxMenu
                    items={teamView!.items} value={mailboxFilter} unread={teamUnread}
                    onChange={id => { startOver(); setMailboxFilter(id); }}
                    onSaved={async hidden => {
                      if (hidden.has(mailboxFilter)) setMailboxFilter('');
                      startOver();
                      await mutateTeamView(); await mutateThreads(); refreshMail();
                    }}
                  />
                )}
                {/* 時系列 / 重要度: one tap, always in view */}
                {!DATE_ONLY_TABS.includes(tab) && (
                  <div role="group" aria-label="並べ方" className="ml-auto flex">
                    {([['time', '時系列'], ['importance', '重要度']] as const).map(([mode, label]) => (
                      <button key={mode} type="button" data-testid={`view-${mode}`} aria-pressed={viewMode === mode} onClick={() => switchViewMode(mode)}
                        className={`min-h-10 rounded-md px-1.5 text-xs focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark md:min-h-6.5 ${viewMode === mode ? 'font-semibold text-ink underline decoration-2 underline-offset-4' : 'text-ink-3 hover:text-ink'}`}>
                        {label}
                      </button>
                    ))}
                  </div>
                )}
                <button type="button" onClick={sync} disabled={syncing} aria-label="更新" title="更新"
                  className={`grid h-10 w-10 place-items-center rounded-md text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-mark disabled:opacity-60 md:h-6.5 md:w-6.5 ${DATE_ONLY_TABS.includes(tab) ? 'ml-auto' : 'ml-1'}`}>
                  <Icon name="refresh" className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>
          )}
        </div>

        <div ref={listRef} className="split:min-h-0 split:flex-1 split:overflow-y-auto split:overscroll-contain split:[scrollbar-width:thin]">
          {selectionMode && tab === 'drafts' && (
            <BulkBar
              label={`${selected.size} 件を選択中`} checked={selected.size === drafts.length} partly={selected.size < drafts.length} checkAllLabel="表示中の下書きをすべて選択"
              onCheckAll={() => setSelected(selected.size === drafts.length ? new Set() : new Set(drafts.map(d => d.id)))}
              onClear={clearSelection} busy={bulkLoading} confirm={`${selected.size} 件を削除します。元に戻せません。`} onDelete={bulkDeleteDrafts}
            />
          )}
          {selectionMode && tab !== 'drafts' && (
            <BulkBar
              label={isAllSelected ? `全 ${totalCount} 件を選択中` : `${selected.size} 件を選択中`}
              checked={selected.size === threads.length} partly={!isAllSelected && selected.size < threads.length}
              checkAllLabel={isAllSelected ? 'すべての選択を解除' : '表示中のメールをすべて選択'}
              onCheckAll={selectAll} onClear={clearSelection} busy={bulkLoading}
              confirm={`${mailboxView === 'team' ? '全員のメールから削除します。' : `${isAllSelected ? totalCount : selected.size} 件を削除します。`}元に戻せません。`}
              onDelete={() => performBulkAction('delete')}
              actions={<>
                <BulkButton onClick={() => performBulkAction('read')} disabled={bulkLoading} title="既読にする">既読</BulkButton>
                <BulkButton onClick={() => performBulkAction('unread')} disabled={bulkLoading} title="未読にする">未読</BulkButton>
                {mailboxView === 'team' && <BulkStatus onPick={status => performBulkAction('status', { status })} disabled={bulkLoading} />}
                {tab !== 'spam' && <BulkImportance onPick={(importance, remember_sender) => performBulkAction('importance', { importance, remember_sender })} disabled={bulkLoading} />}
                {tab === 'spam'
                  ? <BulkButton onClick={() => performBulkAction('unspam')} disabled={bulkLoading} title="迷惑メールではない">迷惑でない</BulkButton>
                  : <BulkButton onClick={() => performBulkAction('spam')} disabled={bulkLoading} title="迷惑メールにする">迷惑</BulkButton>}
              </>}
            />
          )}

          {showSpinner ? (
            <div role="status" className="py-16 text-center">
              <div className="inline-block h-5 w-5 animate-spin rounded-full border-2 border-ink-3 border-t-transparent" />
              <p className="mt-2 text-sm text-ink-3">読み込み中…</p>
            </div>
          ) : isLoading || !initialized ? null : tab === 'drafts' ? (
            drafts.length === 0 ? <Empty title={EMPTY_TEXT.drafts} /> : drafts.map((d, i) => (
              <DraftRow
                key={d.id} d={d} wide={wide} isSelected={selected.has(d.id)} selectionMode={selectionMode}
                onOpen={() => { if (d.thread_id) router.push(`/threads/${d.thread_id}?draft=${d.id}`); else setCompose({ draftId: d.id }); }}
                onToggle={() => toggleSelect(d.id, i)} onDelete={() => askDeleteDraft(d)}
              />
            ))
          ) : importanceMode ? (
            <ImportancePanels panels={panels} collapsed={collapsed} onToggle={togglePanel} renderRow={row}
              onMore={level => setPanelLimit(prev => ({ ...prev, [level]: Math.min(prev[level] + PANEL_STEP, PANEL_MAX) }))} />
          ) : threads.length === 0 ? (
            <Empty title={isSearching ? '一致するメールはありません' : EMPTY_TEXT[tab] ?? 'メールはありません'}>
              {isSearching ? (
                <>
                  <p className="mt-1 text-xs text-ink-3">条件を変えるか、検索をクリアしてください。</p>
                  <button type="button" onClick={clearSearch} className="btn btn-secondary mt-4">検索をクリア</button>
                </>
              ) : tab === 'unread' ? (
                <button type="button" onClick={() => switchTab('')} className="btn btn-secondary mt-4">すべてのメールを見る</button>
              ) : null}
            </Empty>
          ) : (
            <>
              {selected.size === threads.length && totalCount > threads.length && (
                <p className="border-b border-line bg-side px-3.5 py-2 text-xs text-ink-2">
                  {isAllSelected ? `この一覧の全 ${totalCount} 件を選んでいます。` : `このページの ${threads.length} 件を選んでいます。`}
                  <button type="button" onClick={() => (isAllSelected ? clearSelection() : setIsAllSelected(true))} className="ml-1 min-h-10 font-semibold text-mark hover:underline md:min-h-0">
                    {isAllSelected ? '選択を解除' : `この一覧の全 ${totalCount} 件を選ぶ`}
                  </button>
                </p>
              )}
              {threads.map(row)}
            </>
          )}

          {!isLoading && tab === 'drafts' && drafts.length > 0 && <p className="px-3.5 py-3 text-xs tabular-nums text-ink-3">{drafts.length} 件</p>}
          {!isLoading && tab !== 'drafts' && !importanceMode && threads.length > 0 && (
            <div className="flex min-h-12 items-center gap-2 px-4 py-2 md:px-3.5">
              <p className="flex-1 text-xs tabular-nums text-ink-3">{cursorStack.length * 50 + 1}〜{cursorStack.length * 50 + threads.length} 件</p>
              {cursorStack.length > 0 && (
                <button type="button" onClick={() => { const rest = cursorStack.slice(0, -1); startOver(); setCursorStack(rest); }} disabled={threadsValidating} className="btn btn-secondary btn-sm">前へ</button>
              )}
              {nextCursor && (
                <button type="button" onClick={() => { const more = [...cursorStack, nextCursor]; startOver(); setCursorStack(more); }} disabled={threadsValidating} className="btn btn-secondary btn-sm">次へ</button>
              )}
            </div>
          )}
        </div>
      </section>
    </>
  );
}
