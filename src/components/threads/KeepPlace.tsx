'use client';
import { Component, type RefObject } from 'react';

type Place = { top: number; rows: { id: string; y: number }[] };

// The rows of the mail list are less high when the list has the whole window than when a mail is open beside it, so the same scroll
// position is a different place in the list (and the part above the list has another height, too). This keeps the rows where they
// are on screen when `watch` changes: the mail that was clicked if it is there, otherwise the first one in view.
// (A class, because only getSnapshotBeforeUpdate can look at the page as it was just before a change.)
export default class KeepPlace extends Component<{ box: RefObject<HTMLElement | null>; openId: string | null; watch: string; active: boolean }> {
  private rows(): HTMLElement[] { const box = this.props.box.current; return box ? Array.from(box.querySelectorAll<HTMLElement>('[data-thread-id]')) : []; }

  getSnapshotBeforeUpdate(prev: { watch: string }): Place | null {
    const { box, watch, active, openId } = this.props;
    if (!active || !box.current || prev.watch === watch) return null;
    const { top, bottom } = box.current.getBoundingClientRect();
    const rows = this.rows().map(el => ({ id: el.dataset.threadId!, y: el.getBoundingClientRect().top })).filter(r => r.y >= top && r.y < bottom);
    return { top: box.current.scrollTop, rows: [...rows.filter(r => r.id === openId), ...rows.filter(r => r.id !== openId)] };
  }

  componentDidUpdate(_prev: unknown, _state: unknown, was: Place | null) {
    const box = this.props.box.current;
    if (!was || !box) return;
    const byId = new Map(this.rows().map(el => [el.dataset.threadId!, el]));
    if (was.top === 0) { // at the top: stay there, unless the open mail would be out of view
      const open = this.props.openId ? byId.get(this.props.openId) : undefined;
      const below = open ? open.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom : 0;
      if (below > 0) box.scrollTop += below;
      return;
    }
    const still = was.rows.find(r => byId.has(r.id));
    if (still) box.scrollTop += byId.get(still.id)!.getBoundingClientRect().top - still.y;
  }

  render() { return null; }
}
