'use client';
import { use, useContext, useEffect, useState, useRef, useCallback, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Modal from '@/components/Modal';
import UserAvatar from '@/components/UserAvatar';
import Icon from '@/components/ui/Icon';
import Menu, { MenuItem, MenuLabel, MenuLine } from '@/components/ui/Menu';
import StatusMark, { PROGRESS_CHIP } from '@/components/ui/StatusMark';
import { MAIL_CHANGED, MailListContext } from '@/components/threads/mail-list-context';
import { STATUS_LABELS, STATUS_PROGRESS, type ThreadAssignee } from '@/components/threads/ThreadRow';
import { useSplitView } from '@/hooks/useMediaQuery';
import ComposeForm, { type SendPayload } from '@/components/ComposeForm';
import { refreshMail } from '@/lib/unread-client';
import { IMPORTANCE_LABELS, IMPORTANCE_LEVELS, importanceReasonLabel, type ImportanceLevel } from '@/lib/importance';

type Props = { params: Promise<{ id: string }> };

type Message = {
  id: string;
  direction: 'incoming' | 'outgoing';
  from: { name: string | null; email: string };
  to: string;
  cc: string | null;
  subject: string;
  sent_at: string;
  text_body: string | null;
  html_body: string | null;
  has_attachments: boolean;
  attachments: { id: string; filename: string; size: number; content_type: string }[];
};

type ThreadData = {
  id: string;
  subject: string;
  status: string;
  is_spam: boolean;
  importance: ImportanceLevel;
  importance_reason: string | null;
  importance_manual: boolean;
  permissions: { can_view: boolean; can_reply: boolean; can_assign: boolean };
  mailbox: { id: string; name: string; type: string; email_address?: string; mattermost_channel_id?: string | null };
  assigned_user: ThreadAssignee | null;
  last_replied_by: { id: string; name: string } | null;
  mattermost: string | null;
  messages: Message[];
  unread_count: number;
};

type User = { id: string; name: string; email: string; mattermost_user_id: string | null };

// Shared mail only: 3 statuses
const STATUS_OPTIONS = [
  { value: 'open', label: '未対応' },
  { value: 'in_progress', label: '対応中' },
  { value: 'done', label: '完了' },
];

function formatDate(d: string) {
  return new Date(d).toLocaleString('ja-JP', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatShortDate(d: string) {
  return new Date(d).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function getPreview(m: Message) {
  const raw = m.text_body || (m.html_body ? m.html_body.replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]*>/g, ' ') : '');
  return raw.replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 90);
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

function getInitial(msg: Message) {
  if (msg.direction === 'outgoing') return '送';
  return (msg.from.name?.[0] || msg.from.email[0]).toUpperCase();
}

// Detect if HTML email contains quoted/previous content
function htmlHasQuote(html: string): boolean {
  return /<blockquote/i.test(html)
    || /class="gmail_quote"/i.test(html)
    || /class="gmail_extra"/i.test(html)
    || /class="yahoo_quoted"/i.test(html)
    || /id="divRplyFwdMsg"/i.test(html)
    || /id="appendonsend"/i.test(html);
}

// Find the line index where quoted content begins in plain text
function findTextQuoteBoundary(text: string): number | null {
  const lines = text.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    // Classic "> " quoting
    if (line.startsWith('>')) {
      return i > 1 && lines[i - 1].trim() === '' ? i - 1 : i;
    }
    // "On [date], [name] wrote:" (single or two-line version)
    const twoLine = line + ' ' + (lines[i + 1] || '');
    if (/^On .{5,250} wrote:\s*$/.test(twoLine) || /^On .{5,250} wrote:\s*$/.test(line)) {
      return i > 1 && lines[i - 1].trim() === '' ? i - 1 : i;
    }
    // Outlook-style separators
    if (/_{10,}/.test(line) || /^-{5,}\s*(Original Message|転送済みのメッセージ)\s*-{5,}$/i.test(line)) {
      return i > 1 && lines[i - 1].trim() === '' ? i - 1 : i;
    }
  }
  return null;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function linkifyText(text: string, onEmail?: (addr: string) => void): (string | JSX.Element)[] {
  const parts: (string | JSX.Element)[] = [];
  const re = /(https?:\/\/\S+)|([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g;
  let lastIndex = 0;
  let match;
  while ((match = re.exec(text)) !== null) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    if (match[1]) {
      const url = match[1].replace(/[.,!?;:'")\]>]+$/, '');
      parts.push(<a key={match.index} href={url} target="_blank" rel="noopener noreferrer" className="text-mark hover:underline break-all">{url}</a>);
    } else {
      const addr = match[2];
      parts.push(<a key={match.index} href={`mailto:${addr}`} onClick={e => { e.preventDefault(); onEmail?.(addr); }} className="text-mark hover:underline break-all">{addr}</a>);
    }
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

function MessageBody({ html, text }: { html: string | null; text: string | null }) {
  const [quoteExpanded, setQuoteExpanded] = useState(false);
  const router = useRouter();
  const composeTo = (addr: string) => router.push(`/threads?compose=${encodeURIComponent(addr)}`);
  const quoteToggleClass = 'mt-2 inline-flex min-h-10 items-center gap-1.5 rounded-md bg-soft px-3 text-xs font-medium text-ink-2 transition-colors hover:bg-line focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:min-h-7';

  if (html) {
    const hasQuote = htmlHasQuote(html);
    const quoteHideStyle = !quoteExpanded && hasQuote
      ? 'blockquote,.gmail_quote,.gmail_extra,.yahoo_quoted,[id="divRplyFwdMsg"],[id="appendonsend"]{display:none!important}'
      : '';
    const srcDoc = `<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_blank"><style>
html,body{margin:0;padding:0}
body{font-family:'Hiragino Sans','Noto Sans JP','Noto Sans CJK JP','Yu Gothic UI',Meiryo,system-ui,sans-serif;font-size:15px;line-height:1.8;color:#171b22;word-break:break-word;overflow-wrap:break-word}
a{color:#2257d6}img{max-width:100%!important;height:auto!important}
table{max-width:100%!important}td,th{word-break:normal;overflow-wrap:break-word}th{white-space:nowrap}
blockquote{border-left:2px solid #c9ced6;margin:8px 0;padding:4px 12px;color:#5f6773}
pre{white-space:pre-wrap;font-family:inherit;word-break:break-word}
${quoteHideStyle}
</style></head><body>${html}</body></html>`;
    return (
      <div>
        <iframe
          key={quoteExpanded ? 'expanded' : 'collapsed'}
          srcDoc={srcDoc}
          sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
          className="w-full border-0 block"
          style={{ minHeight: 24 }}
          onLoad={(e) => {
            const iframe = e.currentTarget;
            const doc = iframe.contentDocument;
            if (doc) {
              // The iframe keeps the browser's default 150px height until we size it, and
              // documentElement.scrollHeight is never smaller than the iframe viewport. Collapse it
              // once so the measurement is the mail's own height (margins included) and a short
              // mail does not keep a large empty area below it.
              const resize = () => {
                const body = doc.body;
                if (!body) return;
                iframe.style.height = '0px';
                iframe.style.height = Math.max(doc.documentElement.scrollHeight, body.scrollHeight) + 'px';
              };
              resize();
              // many mails carry images without width/height, so the height is only final once they arrive
              for (const img of Array.from(doc.images)) {
                if (img.complete) continue;
                img.addEventListener('load', resize, { once: true });
                img.addEventListener('error', resize, { once: true });
              }
              doc.addEventListener('click', (ev) => {
                const a = (ev.target as HTMLElement)?.closest?.('a[href^="mailto:"]') as HTMLAnchorElement | null;
                if (a) {
                  ev.preventDefault();
                  const addr = decodeURIComponent(a.getAttribute('href')!.slice(7).split('?')[0].split(',')[0]);
                  composeTo(addr);
                }
              });
            }
          }}
          title="メール本文"
        />
        {hasQuote && (
          <button
            type="button"
            aria-expanded={quoteExpanded}
            onClick={() => setQuoteExpanded(v => !v)}
            className={quoteToggleClass}
          >
            <span className="tracking-widest leading-none">···</span>
            {quoteExpanded ? '引用を閉じる' : '前のメールを表示'}
          </button>
        )}
      </div>
    );
  }

  if (text) {
    const boundary = findTextQuoteBoundary(text);
    const bodyClass = 'whitespace-pre-wrap break-words font-sans text-[15px] leading-[1.8] text-ink';
    if (boundary === null) {
      return <pre className={bodyClass}>{linkifyText(text, composeTo)}</pre>;
    }
    const lines = text.split('\n');
    const main = lines.slice(0, boundary).join('\n').trimEnd();
    const quote = lines.slice(boundary).join('\n');
    return (
      <div>
        <pre className={bodyClass}>{linkifyText(main, composeTo)}</pre>
        <button
          type="button"
          aria-expanded={quoteExpanded}
          onClick={() => setQuoteExpanded(v => !v)}
          className={quoteToggleClass}
        >
          <span className="tracking-widest leading-none">···</span>
          {quoteExpanded ? '引用を閉じる' : '前のメールを表示'}
        </button>
        {quoteExpanded && (
          <pre className="mt-3 whitespace-pre-wrap break-words border-l-2 border-edge pl-3 font-sans text-[15px] leading-[1.8] text-ink-3">
            {linkifyText(quote, composeTo)}
          </pre>
        )}
      </div>
    );
  }

  return <p className="text-sm text-ink-3">本文なし</p>;
}

function ThreadDetailPageInner({ params }: Props) {
  const { id } = use(params);
  const [data, setData] = useState<ThreadData | null>(null);
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [showReply, setShowReply] = useState(false);
  const [replyInitialTo, setReplyInitialTo] = useState<string[]>([]);
  const [replyInitialCc, setReplyInitialCc] = useState<string[]>([]);
  const [replyQuote, setReplyQuote] = useState<{ header: string; html: string } | null>(null);
  const lastIncomingIdRef = useRef('');
  const [replyDraftId, setReplyDraftId] = useState<string | undefined>(undefined);
  const [showForward, setShowForward] = useState(false);
  const [forwardInitialBody, setForwardInitialBody] = useState('');
  const [forwardInitialSubject, setForwardInitialSubject] = useState('');
  const [expandedMsgs, setExpandedMsgs] = useState<Set<string>>(new Set());
  const [expandedInfo, setExpandedInfo] = useState<Set<string>>(new Set());
  const [rememberSender, setRememberSender] = useState(false);
  const [showMoveModal, setShowMoveModal] = useState(false);
  const [teamMailboxes, setTeamMailboxes] = useState<{ id: string; display_name: string; email_address: string }[]>([]);
  const [moveTarget, setMoveTarget] = useState('');
  const [moving, setMoving] = useState(false);
  const [moveStep, setMoveStep] = useState<'idle' | 'transferring' | 'done'>('idle');
  const [discussPosting, setDiscussPosting] = useState(false);
  const [discussOpen, setDiscussOpen] = useState(false);
  const [discussChannels, setDiscussChannels] = useState<{ id: string; name: string; visibility: string }[]>([]);
  const [discussChoice, setDiscussChoice] = useState(''); // '' = the mailbox's own channel
  const router = useRouter();
  const searchParams = useSearchParams();
  const backUrl = '/threads' + (searchParams.get('back') ?? '');
  const replyBoxRef = useRef<HTMLDivElement>(null);
  const forwardBoxRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [showScrollTop, setShowScrollTop] = useState(false);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const list = useContext(MailListContext); // the list beside this mail
  const split = useSplitView();

  const load = useCallback(async () => {
    try {
      const tRes = await fetch(`/api/threads/${id}`);
      if (!tRes.ok) { router.push(backUrl); return; }
      const tData = await tRes.json();

      // Filter assignable users to those with can_reply on this mailbox (team),
      // or all users for personal mailboxes (owner manages their own inbox)
      const usersUrl = tData.mailbox?.type === 'team'
        ? `/api/users?mailbox_id=${tData.mailbox.id}`
        : '/api/users';
      const uData = await fetch(usersUrl).then(r => r.json());

      setData(tData);
      list.current?.reveal(tData.mailbox?.type === 'team' ? 'team' : 'personal');
      setLoadError(null);
      setUsers(uData.items || []);
      if (tData.messages?.length) {
        const lastId = tData.messages[tData.messages.length - 1].id;
        setExpandedMsgs(new Set([lastId]));
      }
      setLoading(false);
      // Always mark as read when opening a thread; the unread counts and lists are asked again only once that is saved
      fetch(`/api/threads/${id}/read`, { method: 'POST' }).then(refreshMail).catch(() => {});
    } catch {
      setLoadError('スレッドを読み込めませんでした。通信の状態を確認して、もう一度お試しください。');
      setLoading(false);
    }
  }, [id, router]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);

  // something done in the list beside it changed this mail: take over the new state, and leave what is open and being written alone
  useEffect(() => {
    const onChange = () => { fetch(`/api/threads/${id}`).then(r => (r.ok ? r.json() : null)).then(d => { if (d) setData(d); }).catch(() => {}); };
    window.addEventListener(MAIL_CHANGED, onChange);
    return () => window.removeEventListener(MAIL_CHANGED, onChange);
  }, [id]);

  /** This mail is no longer in the list. Beside the list, go on with the next one; on a narrow screen, back to the list. */
  function leave() {
    const next = split ? list.current?.next(id) : null;
    list.current?.patch(id, null);
    refreshMail();
    const back = searchParams.get('back');
    router.replace(next ? `/threads/${next}${back ? `?back=${encodeURIComponent(back)}` : ''}` : backUrl);
  }

  function retryLoad() {
    setLoadError(null);
    setLoading(true);
    void load();
  }

  // Auto-open reply form when ?draft=ID is in URL (coming from drafts list)
  const urlDraftId = searchParams.get('draft');
  const autoOpenedDraftRef = useRef(false);
  useEffect(() => {
    if (!data || !urlDraftId || autoOpenedDraftRef.current) return;
    autoOpenedDraftRef.current = true;
    setReplyDraftId(urlDraftId);
    openReply();
    // Clean up URL so refresh doesn't re-open
    const url = new URL(window.location.href);
    url.searchParams.delete('draft');
    window.history.replaceState({}, '', url.toString());
  }, [data, urlDraftId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    function onScroll() {
      const scrollY = window.scrollY;
      const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
      setShowScrollTop(scrollY > 300);
      setShowScrollBottom(maxScroll - scrollY > 300);
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  function flashMsg(type: 'success' | 'error', text: string) {
    setMsg({ type, text });
    setTimeout(() => setMsg(null), 3000);
  }

  function openReply() {
    const mailboxEmail = data?.mailbox?.email_address;
    const lastIncoming = data?.messages?.slice().reverse().find(
      m => m.direction === 'incoming' && m.from.email !== mailboxEmail
    );
    const replyTarget = lastIncoming || data?.messages?.[data.messages.length - 1];
    lastIncomingIdRef.current = replyTarget?.id || '';
    if (lastIncoming) {
      setReplyInitialTo([lastIncoming.from.email]);
      setReplyInitialCc((lastIncoming.cc || '').split(/,\s*/).map((s: string) => s.trim()).filter(Boolean));
      const qHtml = lastIncoming.html_body
        || `<pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(lastIncoming.text_body || '')}</pre>`;
      setReplyQuote({ header: `${formatDate(lastIncoming.sent_at)}、${lastIncoming.from.name || lastIncoming.from.email || ''}:`, html: qHtml });
    } else {
      setReplyInitialTo([]);
      setReplyInitialCc([]);
      setReplyQuote(null);
    }
    setShowReply(true);
    setTimeout(() => replyBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }

  async function handleReplySend(payload: SendPayload): Promise<string | null> {
    const msgId = lastIncomingIdRef.current;
    if (!msgId) return '返信対象のメッセージが見つかりません';
    const fd = new FormData();
    fd.append('html', payload.html);
    fd.append('text', payload.text);
    if (payload.mailboxId) fd.append('fromMailboxId', payload.mailboxId);
    if (payload.to.length) fd.append('to', JSON.stringify(payload.to));
    if (payload.cc.length) fd.append('cc', JSON.stringify(payload.cc));
    if (payload.bcc.length) fd.append('bcc', JSON.stringify(payload.bcc));
    payload.draftAttachmentIds.forEach(id => fd.append('draft_attachment_id', id));
    const res = await fetch(`/api/messages/${msgId}/reply`, { method: 'POST', body: fd });
    if (res.ok) {
      flashMsg('success', '返信を送信しました');
      await load();
      return null;  // ComposeForm calls onCancel (=setShowReply(false)) after contact prompt
    }
    return '送信に失敗しました';
  }

  async function handleReplySchedule(payload: SendPayload, scheduledAt: Date): Promise<string | null> {
    const msgId = lastIncomingIdRef.current;
    if (!msgId) return '返信対象のメッセージが見つかりません';
    const fd = new FormData();
    fd.append('mode', 'reply');
    fd.append('mailboxId', payload.mailboxId);
    fd.append('replyToMessageId', msgId);
    fd.append('to', JSON.stringify(payload.to));
    if (payload.cc.length) fd.append('cc', JSON.stringify(payload.cc));
    if (payload.bcc.length) fd.append('bcc', JSON.stringify(payload.bcc));
    fd.append('html', payload.html);
    fd.append('text', payload.text);
    fd.append('scheduledAt', scheduledAt.toISOString());
    payload.draftAttachmentIds.forEach(id => fd.append('draft_attachment_id', id));
    const res = await fetch('/api/scheduled-sends', { method: 'POST', body: fd });
    if (res.ok) { flashMsg('success', '返信を予約しました'); return null; }  // ComposeForm calls onCancel itself
    const d = await res.json().catch(() => ({}));
    return d.error || '予約に失敗しました';
  }

  function openForward() {
    if (!data) return;
    const lastMsg = data.messages[data.messages.length - 1];
    const body = lastMsg
      ? `<p></p><p style="color:#6b7280;font-size:12px">---- 転送メッセージ ----<br>送信元: ${escapeHtml(lastMsg.from.name || lastMsg.from.email)}<br>日付: ${escapeHtml(formatDate(lastMsg.sent_at))}<br>件名: ${escapeHtml(data.subject || '')}<br>宛先: ${escapeHtml(lastMsg.to)}</p><blockquote style="border-left:3px solid #d1d5db;margin:8px 0;padding:4px 12px;color:#6b7280">${lastMsg.html_body || `<pre style="white-space:pre-wrap;font-family:inherit">${escapeHtml(lastMsg.text_body || '')}</pre>`}</blockquote>`
      : '';
    setForwardInitialBody(body);
    setForwardInitialSubject(`Fw: ${data.subject || ''}`);
    setShowForward(true);
    setTimeout(() => (forwardBoxRef.current ?? replyBoxRef.current)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }

  async function handleForwardSend(payload: SendPayload): Promise<string | null> {
    const fd = new FormData();
    fd.append('to', JSON.stringify(payload.to));
    if (payload.cc.length) fd.append('cc', JSON.stringify(payload.cc));
    if (payload.bcc.length) fd.append('bcc', JSON.stringify(payload.bcc));
    fd.append('subject', payload.subject);
    fd.append('html', payload.html);
    fd.append('text', payload.text);
    fd.append('mailbox_id', payload.mailboxId || data!.mailbox.id);
    payload.draftAttachmentIds.forEach(id => fd.append('draft_attachment_id', id));
    const res = await fetch('/api/messages/compose', { method: 'POST', body: fd });
    if (res.ok) { flashMsg('success', '転送しました'); return null; }  // ComposeForm calls onCancel after contact prompt
    return '転送に失敗しました';
  }

  async function handleForwardSchedule(payload: SendPayload, scheduledAt: Date): Promise<string | null> {
    const fd = new FormData();
    fd.append('mode', 'compose');
    fd.append('mailboxId', payload.mailboxId || data!.mailbox.id);
    fd.append('to', JSON.stringify(payload.to));
    if (payload.cc.length) fd.append('cc', JSON.stringify(payload.cc));
    if (payload.bcc.length) fd.append('bcc', JSON.stringify(payload.bcc));
    fd.append('subject', payload.subject);
    fd.append('html', payload.html);
    fd.append('text', payload.text);
    fd.append('scheduledAt', scheduledAt.toISOString());
    payload.draftAttachmentIds.forEach(id => fd.append('draft_attachment_id', id));
    const res = await fetch('/api/scheduled-sends', { method: 'POST', body: fd });
    if (res.ok) { flashMsg('success', '転送を予約しました'); return null; }  // ComposeForm calls onCancel itself
    const d = await res.json().catch(() => ({}));
    return d.error || '予約に失敗しました';
  }

  async function changeAssign(userId: string) {
    const res = await fetch(`/api/threads/${id}/assign`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: userId || null })
    });
    if (!res.ok) { flashMsg('error', '担当変更に失敗しました'); return; }
    flashMsg('success', '担当を変更しました');
    const u = users.find(x => x.id === userId);
    list.current?.patch(id, { assigned_user: u ? { id: u.id, name: u.name, has_picture: !!u.mattermost_user_id } : null });
    refreshMail();
    await load();
  }

  async function changeStatus(status: string) {
    const res = await fetch(`/api/threads/${id}/status`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status })
    });
    if (res.ok) { flashMsg('success', 'ステータスを変更しました'); list.current?.patch(id, { status }); refreshMail(); await load(); }
    else flashMsg('error', 'ステータス変更に失敗しました');
  }

  // 重要度モード: move this thread to a tier by hand; with rememberSender its sender's mail goes there from now on too
  async function changeImportance(level: ImportanceLevel) {
    const res = await fetch(`/api/threads/${id}/importance`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ level, remember_sender: rememberSender })
    });
    if (!res.ok) { flashMsg('error', '重要度を変更できませんでした'); return; }
    const d = await res.json().catch(() => ({}));
    setData(prev => prev ? { ...prev, importance: level, importance_reason: 'manual', importance_manual: true } : prev);
    list.current?.patch(id, { importance: level, importance_reason: 'manual' });
    refreshMail();
    flashMsg('success', d.remembered_senders > 0
      ? `${IMPORTANCE_LABELS[level]}にしました。この差出人のメールは今後も${IMPORTANCE_LABELS[level]}になります`
      : `${IMPORTANCE_LABELS[level]}にしました`);
  }

  async function markUnread() {
    const res = await fetch(`/api/threads/${id}/unread`, { method: 'POST' });
    if (res.ok) { list.current?.patch(id, null); refreshMail(); router.push(backUrl); }
    else flashMsg('error', '未読にするのに失敗しました');
  }

  async function markSpam() {
    const res = await fetch(`/api/threads/${id}/spam`, { method: 'POST' });
    if (res.ok) leave();
    else flashMsg('error', '迷惑メールとしてマークできませんでした');
  }

  async function markUnspam() {
    const res = await fetch(`/api/threads/${id}/unspam`, { method: 'POST' });
    if (res.ok) { refreshMail(); setData(prev => prev ? { ...prev, is_spam: false } : prev); flashMsg('success', '迷惑メールの設定を解除しました。この送信者からのメールは、今後は迷惑メールになりません'); }
    else flashMsg('error', '解除できませんでした');
  }

  async function deleteThread() {
    const confirmMsg = isTeam
      ? '全ユーザーからこのメールは削除されますが、本当に削除してもいいですか？\nこの操作は元に戻せません。'
      : 'このスレッドとすべてのメッセージを完全に削除しますか？\nこの操作は元に戻せません。';
    if (!confirm(confirmMsg)) return;
    const res = await fetch(`/api/threads/${id}/delete`, { method: 'POST' });
    if (res.ok) leave();
    else flashMsg('error', '削除に失敗しました');
  }

  async function openMoveModal() {
    const res = await fetch('/api/mailboxes?mine=1').then(r => r.json()).catch(() => ({ items: [] }));
    // team mailboxes the person is in, other than the one the thread is already in
    const team = (res.items || []).filter((m: any) => m.type === 'team' && m.id !== data?.mailbox.id);
    setTeamMailboxes(team);
    setMoveTarget(team[0]?.id || '');
    setShowMoveModal(true);
  }

  async function moveThread() {
    if (!moveTarget) return;
    setMoving(true);
    setMoveStep('transferring');
    const start = Date.now();
    const res = await fetch(`/api/threads/${id}/move`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target_mailbox_id: moveTarget })
    });
    // Minimum 1 second display
    const elapsed = Date.now() - start;
    if (elapsed < 1000) await new Promise(r => setTimeout(r, 1000 - elapsed));
    setMoveStep('done');
    if (res.ok) {
      await new Promise(r => setTimeout(r, 700));
      setMoving(false);
      setShowMoveModal(false);
      setMoveStep('idle');
      if (split) { leave(); return; }
      refreshMail();
      await load();
    } else {
      setMoving(false);
      setMoveStep('idle');
      const d = await res.json().catch(() => ({}));
      flashMsg('error', `移動に失敗しました: ${d.error || ''}`);
    }
  }

  // The button opens a list of the channels this person may post to (the admin registers them); it can be pressed again for another channel.
  async function openDiscuss() {
    const d = await fetch('/api/mattermost/channels').then(r => r.json()).catch(() => ({ items: [] }));
    const items = d.items || [];
    setDiscussChannels(items);
    setDiscussChoice(data?.mailbox.mattermost_channel_id ? '' : (items[0]?.id ?? ''));
    setDiscussOpen(true);
  }

  async function postMattermostDiscuss() {
    if (!discussChoice && !data?.mailbox.mattermost_channel_id) {
      flashMsg('error', '投稿先のチャンネルを選んでください');
      return;
    }
    setDiscussPosting(true);
    const res = await fetch(`/api/threads/${id}/mattermost/discuss`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(discussChoice ? { channel_ref_id: discussChoice } : {}),
    });
    setDiscussPosting(false);
    setDiscussOpen(false);
    if (res.ok) {
      const d = await res.json();
      flashMsg('success', 'Mattermostに投稿しました');
      await load();
    } else {
      const d = await res.json().catch(() => ({}));
      const errMap: Record<string, string> = {
        no_channel_configured: 'チャンネルIDが設定されていません',
        channel_not_allowed: 'このチャンネルには投稿できません',
        mattermost_not_configured: 'Mattermost Bot Tokenが設定されていません',
        mattermost_api_error: 'Mattermost APIエラー',
      };
      flashMsg('error', errMap[d.error] || 'Mattermostへの投稿に失敗しました');
    }
  }

  function toggleMsg(msgId: string) {
    setExpandedMsgs(prev => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId); else next.add(msgId);
      return next;
    });
  }

  if (loading) {
    return (
      <div role="status" aria-live="polite" className="py-24 text-center">
        <div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-ink-3 border-t-transparent" />
        <p className="mt-3 text-sm text-ink-3">読み込み中…</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="mx-auto max-w-sm px-4 py-24 text-center">
        <Icon name="warning" className="mx-auto h-8 w-8 text-ink-3" strokeWidth={1.4} />
        <p role={loadError ? 'alert' : undefined} className="mb-4 mt-3 text-sm text-ink-2">{loadError ?? 'スレッドが見つかりません'}</p>
        <div className="flex justify-center gap-2">
          <Link href={backUrl} className="btn btn-secondary">一覧に戻る</Link>
          {loadError && <button type="button" onClick={retryLoad} className="btn btn-primary">再試行</button>}
        </div>
      </div>
    );
  }

  const isTeam = data.mailbox.type === 'team';
  const canReply = data.permissions.can_reply;
  const canAssign = data.permissions.can_assign;
  const backLabel = searchParams.get('back') ? '検索結果' : '受信トレイ';
  const replyTo = data.messages.filter(m => m.direction === 'incoming').at(-1)?.from;
  const chip = 'inline-flex min-h-10 max-w-full items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-xs md:min-h-7';
  const plainChip = `${chip} border border-line text-ink-2`;
  const down = <Icon name="down" className="h-3 w-3 opacity-70" strokeWidth={2} />;
  const assigneeIcon = data.assigned_user
    ? <UserAvatar userId={data.assigned_user.id} name={data.assigned_user.name} hasPicture={data.assigned_user.has_picture} tone="dark" className="-ml-1 h-5 w-5 text-[10px]" />
    : <Icon name="user" className="h-3.5 w-3.5" />;

  return (
    <div className="pb-6">
      {msg && (
        <div
          role={msg.type === 'error' ? 'alert' : 'status'}
          aria-live={msg.type === 'error' ? 'assertive' : 'polite'}
          className={`fixed inset-x-3 top-3 z-50 break-words rounded-xl px-4 py-3 text-sm font-medium text-white shadow-xl sm:left-auto sm:right-4 sm:top-4 sm:max-w-md ${msg.type === 'success' ? 'bg-ok' : 'bg-alert'}`}
        >
          {msg.text}
        </div>
      )}

      {/* It starts where it sticks (the top of the window), so it does not move when the scrolling begins */}
      <div className="sticky top-0 z-30 border-b border-line bg-panel px-4 pb-2 pt-2 md:px-6 md:pt-3">
        <div className="flex items-start gap-1.5">
          <Link href={backUrl} aria-label={backLabel} title={`${backLabel}へ戻る`}
            className="-ml-2.5 grid h-10 w-10 shrink-0 place-items-center rounded-lg text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:h-8.5 md:w-8.5 split:hidden">
            <Icon name="left" strokeWidth={1.9} />
          </Link>
          <h1 title={data.subject || undefined} className="line-clamp-2 min-w-0 flex-1 self-center break-words text-base font-bold leading-snug text-ink md:text-lg">
            {data.subject || '(件名なし)'}
          </h1>
          <button type="button" onClick={openForward} className="btn btn-secondary max-md:hidden">転送</button>
          {canReply ? (
            <button type="button" onClick={openReply} className="btn btn-primary"><Icon name="reply" className="h-4 w-4" strokeWidth={1.9} />返信</button>
          ) : (
            <span title="返信権限がありません" className="inline-flex min-h-10 shrink-0 items-center rounded-lg bg-soft px-3 text-xs text-ink-3 md:min-h-8.5">返信不可</span>
          )}
          <Menu align="right" label="その他の操作" title="その他の操作" className="-mr-2 split:mr-0 grid h-10 w-10 place-items-center rounded-lg text-ink-2 hover:bg-soft hover:text-ink md:h-8.5 md:w-8.5" button={<Icon name="dots" strokeWidth={2.6} />}>
            <div className="md:hidden"><MenuItem icon="forward" onClick={openForward}>転送</MenuItem></div>
            <MenuItem icon="mail" onClick={markUnread} title="未読にする">未読に戻す</MenuItem>
            <MenuItem icon="move" onClick={openMoveModal}>別のメールボックスへ移動</MenuItem>
            {isTeam && <MenuItem icon="chat" onClick={openDiscuss} disabled={discussPosting}>{discussPosting ? '投稿中…' : 'Mattermostで相談'}</MenuItem>}
            <MenuLine />
            {data.is_spam
              ? <MenuItem icon="check" onClick={markUnspam}>迷惑メールではない</MenuItem>
              : <MenuItem icon="ban" onClick={markSpam}>迷惑メールにする</MenuItem>}
            <MenuItem icon="trash" tone="danger" onClick={deleteThread}>削除</MenuItem>
          </Menu>
          {/* beside the list (wide screens): close the mail, and the list has the whole window again. Narrow screens have the arrow on the left. */}
          <Link href={backUrl} aria-label="メールを閉じる" title="メールを閉じて、一覧を広げる"
            className="-mr-2 hidden h-8.5 w-8.5 shrink-0 place-items-center rounded-lg text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark split:grid">
            <Icon name="close" strokeWidth={1.9} />
          </Link>
        </div>

        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          {isTeam && (
            <Menu title="ステータスを変更" className={`${chip} font-semibold ${PROGRESS_CHIP[STATUS_PROGRESS[data.status] ?? 'off']}`}
              button={<><StatusMark progress={STATUS_PROGRESS[data.status] ?? 'off'} label={STATUS_LABELS[data.status] ?? data.status} />{down}</>}>
              <MenuLabel>ステータス</MenuLabel>
              {STATUS_OPTIONS.map(o => (
                <MenuItem key={o.value} selected={data.status === o.value || (o.value === 'in_progress' && data.status === 'waiting')} onClick={() => changeStatus(o.value)}>
                  <StatusMark progress={STATUS_PROGRESS[o.value]} label={o.label} />
                </MenuItem>
              ))}
            </Menu>
          )}

          {isTeam && (canAssign ? (
            <Menu title="担当者を変更" className={`${plainChip} hover:bg-soft hover:text-ink`}
              button={<>{assigneeIcon}<span className="max-w-28 truncate">{data.assigned_user ? data.assigned_user.name : '担当を決める'}</span>{down}</>}>
              <MenuLabel>担当者</MenuLabel>
              <MenuItem selected={!data.assigned_user} onClick={() => changeAssign('')}>未担当</MenuItem>
              {users.map(u => <MenuItem key={u.id} selected={data.assigned_user?.id === u.id} onClick={() => changeAssign(u.id)}><UserAvatar userId={u.id} name={u.name} hasPicture={!!u.mattermost_user_id} className="h-5.5 w-5.5 text-[10.5px]" />{u.name}</MenuItem>)}
            </Menu>
          ) : (
            <span title="担当変更権限がありません" className={`${plainChip} !text-ink-3`}>{assigneeIcon}<span className="max-w-28 truncate">{data.assigned_user ? data.assigned_user.name : '未担当'}</span></span>
          ))}

          {/* 重要度 (重要度モード): which panel of the list the mail is in */}
          {!data.is_spam && (
            <Menu testId="importance-chip" title="重要度を変更" width="min-w-64" className={`${plainChip} hover:bg-soft hover:text-ink`} button={<>{IMPORTANCE_LABELS[data.importance]}{down}</>}>
              <MenuLabel>重要度{importanceReasonLabel(data.importance_reason) && <span className="ml-1.5 font-normal">{data.importance_manual ? '手で変更済み' : `自動判定: ${importanceReasonLabel(data.importance_reason)}`}</span>}</MenuLabel>
              {IMPORTANCE_LEVELS.map(level => (
                <MenuItem key={level} testId={`importance-set-${level}`} selected={data.importance === level} onClick={() => changeImportance(level)}>{IMPORTANCE_LABELS[level]}</MenuItem>
              ))}
              <MenuLine />
              <label data-keep-open className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-xs text-ink-2 hover:bg-soft md:min-h-8">
                <input type="checkbox" data-testid="importance-remember" className="h-4 w-4 shrink-0 rounded border-edge accent-primary" checked={rememberSender} onChange={e => setRememberSender(e.target.checked)} />
                この差出人のメールも今後この段にする
              </label>
            </Menu>
          )}

          <span title={data.mailbox.email_address || data.mailbox.name} className="inline-flex min-h-7 min-w-0 max-w-full items-center px-1 text-xs text-ink-3">
            <span className="truncate">{data.mailbox.name}</span>
          </span>
        </div>
      </div>

      <div className="px-4 md:px-6">
        {data.messages.length > 1 && (
          <div className="flex max-w-3xl items-center justify-between pt-3">
            <span className="text-xs text-ink-3">{data.messages.length} 件のメッセージ</span>
            <button
              type="button"
              onClick={() => setExpandedMsgs(
                expandedMsgs.size === data.messages.length
                  ? new Set([data.messages[data.messages.length - 1].id])
                  : new Set(data.messages.map(m => m.id))
              )}
              className="-mr-2 inline-flex min-h-10 items-center rounded-md px-2 text-xs font-semibold text-ink-2 hover:bg-soft hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:min-h-7"
            >
              {expandedMsgs.size === data.messages.length ? 'すべて折りたたむ' : 'すべて展開'}
            </button>
          </div>
        )}

        <div className="max-w-3xl divide-y divide-line">
          {data.messages.map(m => {
            const isExpanded = expandedMsgs.has(m.id);
            const isOut = m.direction === 'outgoing';
            const preview = getPreview(m);
            return (
              <article key={m.id} className="py-1.5">
                <div
                  role="button"
                  tabIndex={0}
                  aria-expanded={isExpanded}
                  className="-mx-2 flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-side focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark"
                  onClick={() => toggleMsg(m.id)}
                  onKeyDown={e => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggleMsg(m.id); } }}
                >
                  <div className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-[0.8125rem] font-semibold ${isOut ? 'bg-primary text-white' : 'bg-soft text-ink-2'}`}>{getInitial(m)}</div>
                  <div className="min-w-0 flex-1 leading-snug">
                    <div className="flex items-baseline gap-2">
                      <span className="shrink-0 truncate text-sm font-semibold text-ink max-sm:max-w-full">{isOut ? '送信済み' : (m.from.name || m.from.email)}</span>
                      {isOut && <span className="truncate text-xs text-ink-3">{m.from.email}</span>}
                    </div>
                    {isExpanded ? (
                      <button
                        type="button"
                        aria-expanded={expandedInfo.has(m.id)}
                        title="詳細情報"
                        onClick={e => {
                          e.stopPropagation();
                          setExpandedInfo(prev => {
                            const next = new Set(prev);
                            if (next.has(m.id)) next.delete(m.id); else next.add(m.id);
                            return next;
                          });
                        }}
                        className="-my-2.5 inline-flex min-h-10 max-w-full items-center gap-1 rounded text-xs text-ink-3 hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:my-0 md:min-h-5"
                      >
                        <span className="truncate">宛先: {m.to}</span>
                        <Icon name="down" className={`h-3 w-3 transition-transform ${expandedInfo.has(m.id) ? 'rotate-180' : ''}`} strokeWidth={2} />
                      </button>
                    ) : (
                      <p className="truncate text-xs text-ink-3">{preview}</p>
                    )}
                  </div>
                  {m.has_attachments && <span role="img" aria-label="添付ファイルあり" className="text-ink-3"><Icon name="clip" className="h-3.5 w-3.5" strokeWidth={2} /></span>}
                  <time dateTime={m.sent_at} className="shrink-0 text-xs tabular-nums text-ink-3">
                    <span className="sm:hidden">{formatShortDate(m.sent_at)}</span><span className="max-sm:hidden">{formatDate(m.sent_at)}</span>
                  </time>
                </div>

                {isExpanded && (
                  <div className="pb-4 md:pl-10.5">
                    {expandedInfo.has(m.id) && (
                      <dl className="mb-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg bg-side px-3 py-2.5 text-xs text-ink-2">
                        {([
                          ['送信元', m.from.name ? `${m.from.name} <${m.from.email}>` : m.from.email],
                          ['宛先', m.to],
                          ...(m.cc ? [['CC', m.cc]] : []),
                          ['日付', formatDate(m.sent_at)],
                          ['件名', m.subject || data.subject],
                        ] as [string, string][]).map(([k, v]) => <div key={k} className="contents"><dt className="whitespace-nowrap text-ink-3">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}
                      </dl>
                    )}
                    <div className="pt-1"><MessageBody html={m.html_body} text={m.text_body} /></div>
                    {m.attachments.length > 0 && (
                      <div className="mt-4">
                        <p className="mb-1.5 text-xs font-semibold text-ink-3">添付ファイル {m.attachments.length} 件</p>
                        <div className="flex flex-wrap gap-2">
                          {m.attachments.map(a => (
                            <a key={a.id} href={`/api/messages/${m.id}/attachment/${a.id}`} title={a.filename}
                              className="flex min-h-10 min-w-0 max-w-full items-center gap-2 rounded-lg border border-line px-3 text-xs text-ink-2 transition-colors hover:bg-soft hover:text-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:min-h-8.5">
                              <Icon name="clip" className="h-4 w-4 text-ink-3" />
                              <span className="truncate font-medium">{a.filename}</span>
                              <span className="shrink-0 whitespace-nowrap text-ink-3">{formatBytes(a.size)}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>

        {/* Reply composer */}
        <div ref={replyBoxRef} className="mt-3 max-w-3xl scroll-mt-32">
          {showReply ? (
            <ComposeForm
              mode="reply"
              defaultMailboxId={data?.mailbox?.id}
              initialTo={replyInitialTo}
              initialCc={replyInitialCc}
              quote={replyQuote}
              threadId={id}
              draftId={replyDraftId}
              onSend={handleReplySend}
              onSchedule={handleReplySchedule}
              onCancel={() => { setShowReply(false); setReplyDraftId(undefined); }}
            />
          ) : canReply ? (
            <button type="button" onClick={openReply}
              className="flex min-h-12 w-full items-center gap-2.5 rounded-xl border border-edge px-3.5 text-left text-sm text-ink-3 transition-colors hover:border-ink-3 hover:text-ink-2 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark">
              <Icon name="reply" className="h-4 w-4" />
              <span className="truncate">{replyTo ? `${replyTo.name || replyTo.email} へ返信を書く` : '返信を書く'}</span>
            </button>
          ) : (
            <p className="rounded-xl bg-side px-4 py-3 text-center text-sm text-ink-3">このメールボックスへの返信権限がありません</p>
          )}
        </div>

        {/* Forward composer */}
        {showForward && (
          <div ref={forwardBoxRef} className="mt-4 max-w-3xl scroll-mt-32">
            <ComposeForm
              mode="forward"
              defaultMailboxId={data?.mailbox?.id}
              initialSubject={forwardInitialSubject}
              initialBody={forwardInitialBody}
              onSend={handleForwardSend}
              onSchedule={handleForwardSchedule}
              onCancel={() => setShowForward(false)}
            />
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Jump to the top / the reply, on long mail. On a phone they sit above the bottom bar (about 6rem tall).
          Not while a reply or a forward is being written: they would cover its send button. */}
      {!(showReply || showForward) && (
        <div className="fixed bottom-[calc(env(safe-area-inset-bottom)+6.5rem)] right-4 z-40 flex flex-col gap-2 md:bottom-6 md:right-6">
          {showScrollTop && (
            <button type="button" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })} title="ページ先頭へ" aria-label="ページ先頭へ"
              className="grid h-11 w-11 place-items-center rounded-full border border-line bg-panel text-ink-2 shadow-lg hover:bg-soft focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:h-9 md:w-9">
              <Icon name="up" strokeWidth={2} />
            </button>
          )}
          {showScrollBottom && (
            <button type="button" onClick={() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' })} title="ページ末尾へ（返信フォーム）" aria-label="ページ末尾へ"
              className="grid h-11 w-11 place-items-center rounded-full border border-line bg-panel text-ink-2 shadow-lg hover:bg-soft focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark md:h-9 md:w-9">
              <Icon name="down" strokeWidth={2} />
            </button>
          )}
        </div>
      )}

      {discussOpen && (
        <Modal title="Mattermostで相談" hint="このメールを投稿するチャンネルを選んでください。別のチャンネルにも、もう一度投稿できます。" size="sm" onClose={() => setDiscussOpen(false)}>
          <div className="space-y-1.5">
            {data.mailbox.mattermost_channel_id && (
              <label className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border border-line px-3 text-sm hover:bg-side"><input type="radio" name="mmch" className="h-4 w-4 shrink-0 accent-primary" checked={discussChoice === ''} onChange={() => setDiscussChoice('')} />このメールアカウントの既定のチャンネル</label>
            )}
            {discussChannels.map(c => (
              <label key={c.id} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border border-line px-3 text-sm hover:bg-side">
                <input type="radio" name="mmch" className="h-4 w-4 shrink-0 accent-primary" checked={discussChoice === c.id} onChange={() => setDiscussChoice(c.id)} />
                <span className="flex-1 truncate">{c.name}</span>
                {c.visibility === 'private' && <span className="shrink-0 text-xs text-ink-3">非公開</span>}
              </label>
            ))}
            {discussChannels.length === 0 && !data.mailbox.mattermost_channel_id && <p className="text-sm text-alert">投稿できるチャンネルがありません。管理者に登録を頼んでください</p>}
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => setDiscussOpen(false)} className="btn btn-secondary">キャンセル</button>
            <button type="button" onClick={postMattermostDiscuss} disabled={discussPosting || (discussChannels.length === 0 && !data.mailbox.mattermost_channel_id)} className="btn btn-primary">{discussPosting ? '投稿中…' : '投稿する'}</button>
          </div>
        </Modal>
      )}

      {showMoveModal && (
        <Modal title="別のメールボックスへ移動" size="sm" onClose={() => { if (!moving) setShowMoveModal(false); }}>
          {moving ? (
            <div role="status" className="flex items-center gap-3 py-4 text-sm font-medium text-ink">
              {moveStep === 'done'
                ? <><span className="grid h-6 w-6 place-items-center rounded-full bg-ok text-white"><Icon name="tick" className="h-4 w-4" strokeWidth={2.6} /></span>移動しました</>
                : <><span className="h-6 w-6 animate-spin rounded-full border-2 border-ink-3 border-t-transparent" />移動しています…</>}
            </div>
          ) : (
            <>
              <p className="mb-4 text-sm leading-relaxed text-ink-2">
                {isTeam ? '移動すると、今のチームからは見えなくなり、移動先のチームで共有・管理されます。担当者が移動先を見られない場合は、担当は外れます。' : '移動すると、チームで共有・管理できるようになります。個人メールからは削除されます。'}
              </p>
              {teamMailboxes.length === 0 ? (
                <p className="text-sm text-alert">移動できるチームメールがありません</p>
              ) : (
                <label className="block">
                  <span className="label">移動先のチームメール</span>
                  <select value={moveTarget} onChange={e => setMoveTarget(e.target.value)} className="select min-h-10 md:min-h-0">
                    {teamMailboxes.map(m => <option key={m.id} value={m.id}>{m.display_name} ({m.email_address})</option>)}
                  </select>
                </label>
              )}
              <div className="mt-5 flex justify-end gap-2">
                <button type="button" onClick={() => setShowMoveModal(false)} className="btn btn-secondary">キャンセル</button>
                <button type="button" onClick={moveThread} disabled={!moveTarget || teamMailboxes.length === 0} className="btn btn-primary">移動する</button>
              </div>
            </>
          )}
        </Modal>
      )}
    </div>
  );
}

export default function ThreadDetailPage({ params }: Props) {
  return (
    <Suspense fallback={
      <div className="py-24 text-center"><div className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-ink-3 border-t-transparent" /></div>
    }>
      <ThreadDetailPageInner params={params} />
    </Suspense>
  );
}
