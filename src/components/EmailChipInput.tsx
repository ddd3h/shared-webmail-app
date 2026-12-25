'use client';
import { useState, useRef, useEffect, KeyboardEvent, ClipboardEvent } from 'react';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Suggestion = { name: string | null; email: string };

interface Props {
  chips: string[];
  onChange: (chips: string[]) => void;
  placeholder?: string;
}

export default function EmailChipInput({ chips, onChange, placeholder }: Props) {
  const [input, setInput] = useState('');
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const q = input.trim();
    if (!q) { setSuggestions([]); setOpen(false); return; }
    debounceRef.current = setTimeout(async () => {
      try {
        const res = await fetch(`/api/contacts?q=${encodeURIComponent(q)}`);
        const data = await res.json();
        const items: Suggestion[] = (data.contacts || [])
          .filter((c: any) => c.email)
          .map((c: any) => ({ name: c.name || null, email: c.email }));
        setSuggestions(items);
        setActiveIdx(-1);
        setOpen(items.length > 0);
      } catch {
        setSuggestions([]); setOpen(false);
      }
    }, 180);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [input]);

  function addChip(value: string) {
    const v = value.trim().replace(/[,;]$/, '').trim();
    if (v && !chips.includes(v)) onChange([...chips, v]);
    setInput('');
    setSuggestions([]);
    setOpen(false);
    setActiveIdx(-1);
  }

  function selectSuggestion(s: Suggestion) {
    const value = s.name ? `${s.name} <${s.email}>` : s.email;
    addChip(value);
    inputRef.current?.focus();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (open && suggestions.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx(i => Math.min(i + 1, suggestions.length - 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx(i => Math.max(i - 1, -1));
        return;
      }
      if (e.key === 'Enter' && activeIdx >= 0) {
        e.preventDefault();
        selectSuggestion(suggestions[activeIdx]);
        return;
      }
      if (e.key === 'Escape') {
        setOpen(false);
        setActiveIdx(-1);
        return;
      }
    }
    if (e.key === 'Enter' || e.key === 'Tab' || e.key === ',' || e.key === ' ') {
      if (input.trim()) { e.preventDefault(); addChip(input); }
    } else if (e.key === 'Backspace' && !input && chips.length > 0) {
      onChange(chips.slice(0, -1));
    }
  }

  function handlePaste(e: ClipboardEvent<HTMLInputElement>) {
    const text = e.clipboardData.getData('text');
    const parsed = text.split(/[\s,;]+/).map(s => s.trim()).filter(Boolean);
    if (parsed.length > 1 || (parsed.length === 1 && (EMAIL_RE.test(parsed[0]) || parsed[0].includes('<')))) {
      e.preventDefault();
      const next = [...chips];
      for (const v of parsed) if (v && !next.includes(v)) next.push(v);
      onChange(next);
    }
  }

  return (
    <div ref={containerRef} className="relative flex-1 min-w-0">
      <div
        className="flex flex-wrap items-center gap-1 cursor-text min-h-10 sm:min-h-[24px]"
        onClick={() => inputRef.current?.focus()}
      >
        {chips.map((chip, i) => {
          const hasName = chip.includes('<') && chip.endsWith('>');
          const email = hasName ? chip.split('<')[1].replace('>', '').trim() : chip;
          const name = hasName ? chip.split('<')[0].trim() : null;
          const valid = EMAIL_RE.test(email);

          return (
            <span
              key={i}
              className={`inline-flex items-center gap-1 pl-2.5 pr-1 py-2 sm:py-0.5 rounded-md text-xs font-medium border max-w-[calc(100%-1rem)] sm:max-w-[200px] ${
                valid
                  ? 'bg-soft text-ink border-soft'
                  : 'bg-alert-soft text-alert border-alert-line'
              }`}
            >
              {/* on a phone the whole address shows, over two lines if it must: who gets the mail has to be readable */}
              <span className="truncate max-sm:whitespace-normal max-sm:wrap-anywhere">
                {name ? <span className="mr-1">{name}</span> : null}
                {name ? <span className="opacity-70 font-normal">&lt;{email}&gt;</span> : email}
              </span>
              <button
                type="button"
                aria-label={`${chip} を削除`}
                title="削除"
                onClick={e => { e.stopPropagation(); onChange(chips.filter((_, j) => j !== i)); }}
                className="w-10 h-10 sm:w-5 sm:h-5 -my-2 sm:my-0 rounded-md inline-flex items-center justify-center text-xl sm:text-sm opacity-70 hover:opacity-100 hover:bg-black/10 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-mark transition-opacity leading-none shrink-0"
              >
                ×
              </button>
            </span>
          );
        })}
        <input
          ref={inputRef}
          type="text"
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          aria-label={placeholder || 'メールアドレス'}
          onBlur={() => {
            // delay so click on suggestion fires first
            setTimeout(() => {
              setOpen(false);
              setActiveIdx(-1);
              if (input.trim()) addChip(input);
            }, 150);
          }}
          placeholder={chips.length === 0 ? placeholder : ''}
          // beside the last address until it is tapped, so it does not keep an empty line open on a phone
          className={`flex-1 ${chips.length > 0 ? 'min-w-3 focus:min-w-[140px]' : 'min-w-[140px]'} sm:min-w-[140px] min-h-10 sm:min-h-0 bg-transparent border-0 outline-hidden text-base sm:text-xs text-ink-2 placeholder-ink-3 py-1 sm:py-0.5`}
        />
      </div>

      {open && suggestions.length > 0 && (
        <ul className="absolute left-0 top-full mt-1 z-50 w-full max-h-60 overflow-y-auto rounded-lg border border-line bg-panel shadow-lg py-1">
          {suggestions.map((s, i) => (
            <li key={s.email}>
              <button
                type="button"
                onMouseDown={e => e.preventDefault()}
                onClick={() => selectSuggestion(s)}
                className={`w-full text-left px-3 py-2.5 sm:py-1.5 min-h-10 sm:min-h-0 text-sm sm:text-xs flex items-baseline gap-2 transition-colors ${
                  i === activeIdx ? 'bg-soft text-ink' : 'text-ink-2 hover:bg-soft'
                }`}
              >
                {s.name && <span className="font-medium truncate">{s.name}</span>}
                <span className={`truncate ${s.name ? 'text-ink-3' : 'font-medium'}`}>{s.email}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
