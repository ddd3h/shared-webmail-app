// HTML mail is often laid out for a 600px window. In a narrower one (a phone) it would be cut off at the right, so its fixed widths
// are let go, a table of figures gets its own sideways scroll, and only what still does not fit is made smaller.
// Works on the document of the mail's iframe, from outside it: the mail itself never runs a script.

const px = (v: string | null | undefined) => (v && /^\s*\d+(\.\d+)?(px)?\s*$/.test(v) ? parseFloat(v) : 0);
const MIN_ZOOM = 0.6;     // smaller than this is unreadable: the rest scrolls sideways
const THIN_COLUMN = 60;   // a column narrower than this breaks a word every few letters

/** Styles for the tables `fitMail` lets scroll */
export const FIT_CSS = '.fit-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}.fit-scroll>table{max-width:none!important;width:max-content!important}.fit-scroll td,.fit-scroll th{min-width:3em;max-width:14em}';

/** Fits the mail into `width`. Returns what takes all of it back, for when the width changes. */
export function fitMail(doc: Document, width: number): () => void {
  const undo: (() => void)[] = [];
  const body = doc.body;
  if (!body || width <= 0) return () => {};
  const tooWide = () => Math.max(doc.documentElement.scrollWidth, body.scrollWidth) > width + 1;
  const style = (el: HTMLElement, name: string, value: string) => {
    const before = el.getAttribute('style');
    el.style.setProperty(name, value, 'important');
    undo.push(() => (before === null ? el.removeAttribute('style') : el.setAttribute('style', before)));
  };
  /** The room from the element's left edge to the window's right edge, with the same margin on both sides */
  const room = (el: Element) => { const left = Math.max(0, el.getBoundingClientRect().left); return width - left - Math.min(left, 24); };

  // Figures: three columns or more, nothing nested. Squeezed into a phone, each column would be a letter or two wide.
  const figures = () => {
    for (const table of Array.from(doc.querySelectorAll('table'))) {
      if (table.querySelector('table,img') || table.closest('.fit-scroll')) continue;
      const row = Array.from(table.rows).reduce<HTMLTableRowElement | null>((a, r) => (!a || r.cells.length > a.cells.length ? r : a), null);
      if (!row || row.cells.length < 3) continue;
      const thin = Array.from(row.cells).some(c => c.offsetWidth < THIN_COLUMN && c.offsetHeight > 60);
      if (!thin && table.getBoundingClientRect().right <= width + 1) continue;
      const box = doc.createElement('div');
      box.className = 'fit-scroll';
      box.style.width = `${Math.max(120, room(table))}px`;
      table.before(box);
      box.append(table);
      undo.push(() => box.replaceWith(table));
    }
  };

  const steps: (() => void)[] = [
    // boxes that are wider than the window by themselves
    () => {
      for (const el of Array.from(doc.querySelectorAll<HTMLElement>('body [width], body [style]'))) {
        if (el.tagName === 'IMG') continue;
        if (px(el.style.minWidth) > width) style(el, 'min-width', '0');
        if (Math.max(px(el.getAttribute('width')), px(el.style.width)) > width) style(el, 'width', 'auto');
      }
    },
    // columns that are too wide together
    () => {
      for (const el of Array.from(doc.querySelectorAll<HTMLElement>('td, th, table'))) {
        if (px(el.style.minWidth)) style(el, 'min-width', '0');
        if (px(el.getAttribute('width')) || px(el.style.width)) style(el, 'width', 'auto');
      }
    },
    // pictures: a percentage does not hold them back inside a table
    () => {
      for (const img of Array.from(doc.images)) {
        const beside = Array.from(img.closest('tr')?.cells ?? []).filter(c => c.querySelector('img')).length || 1;
        const most = Math.floor(Math.max(40, room(img)) / beside);
        if (img.offsetWidth > most) style(img, 'max-width', `${most}px`);
      }
    },
  ];
  for (const step of steps) if (tooWide()) step();
  if (width < 640) figures();
  if (tooWide()) style(body, 'zoom', String(Math.max(MIN_ZOOM, Math.floor((width / Math.max(doc.documentElement.scrollWidth, body.scrollWidth)) * 100) / 100)));

  return () => { for (const back of undo.reverse()) back(); };
}
