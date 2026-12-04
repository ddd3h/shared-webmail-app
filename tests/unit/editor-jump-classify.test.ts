import { describe, it, expect } from 'vitest';
import { classifyJump, isSafeDetail, type CaretMove } from '@/lib/editor-jump';

// classifyJump の決まり（J1〜J5, src/lib/editor-jump.ts）を、それだけで確かめる。
// 本番の記録（2026-11-27〜12-04 の 24 件）の形も、ここで再現する。
const move = (o: Partial<CaretMove> = {}): CaretMove => ({
  oldFrom: 100, mapped: 100, deletedAcross: false, newPos: 100, start: 1, atLineStart: false,
  docChanged: false, remote: false, noMeta: false, recentInput: false, intent: false, focused: true, ...o,
});

describe('classifyJump: 本番の記録の形', () => {
  it('ドラッグ・クリックで先頭へ（pointer, doc は変わらない）は報告しない', () => {
    expect(classifyJump(move({ oldFrom: 21, mapped: 21, newPos: 1, intent: true }))).toBeNull();
    expect(classifyJump(move({ oldFrom: 143, mapped: 143, newPos: 5, intent: true }))).toBeNull(); // iPhone: 貼り付けのあとタップ
  });
  it('Cmd+↑（nav）で先頭へは報告しない', () => {
    expect(classifyJump(move({ oldFrom: 269, mapped: 269, newPos: 1, intent: true, recentInput: true }))).toBeNull();
  });
  it('フォーカスのない Chrome で、印も入力もなく本文が置き換わった（D|, 19→1）: doc・foreign・deleted', () => {
    // 段落ごと置き換わると、古い位置は消えた範囲の中（deletedAcross）。対応付けは消えた範囲の端（ここでは先頭）へ行く
    const v = classifyJump(move({ oldFrom: 19, mapped: 1, deletedAcross: true, newPos: 1, docChanged: true, noMeta: true, focused: false }));
    expect(v).toEqual({ kind: 'doc', extraTags: ['deleted', 'foreign'] });
  });
  it('それが共有で届いた Safari 側（remote, 21→1）: doc・deleted（foreign ではない）', () => {
    const v = classifyJump(move({ oldFrom: 21, mapped: 1, deletedAcross: true, newPos: 1, docChanged: true, remote: true, recentInput: true }));
    expect(v).toEqual({ kind: 'doc', extraTags: ['deleted'] });
  });
});

describe('classifyJump: 自分で打ったものは数えない（J2）', () => {
  it('文字の入力・Enter・貼り付け: カーソルは対応付けた位置より後ろ', () => {
    expect(classifyJump(move({ oldFrom: 50, mapped: 50, newPos: 51, docChanged: true, recentInput: true }))).toBeNull();
    expect(classifyJump(move({ oldFrom: 50, mapped: 50, newPos: 52, atLineStart: true, docChanged: true, recentInput: true }))).toBeNull(); // Enter
  });
  it('Cmd+Backspace で行頭まで消す: 消えた範囲の右端は行頭へ対応付く', () => {
    expect(classifyJump(move({ oldFrom: 50, mapped: 40, newPos: 40, atLineStart: true, docChanged: true, recentInput: true }))).toBeNull();
  });
  it('打っている最中に段落ごと消えても、打った本人の操作なら deleted にしない', () => {
    expect(classifyJump(move({ oldFrom: 50, mapped: 40, deletedAcross: true, newPos: 40, atLineStart: true, docChanged: true, recentInput: true }))).toBeNull();
  });
  it('ほかの人が手前に打った（remote）: カーソルは対応付けどおりに後ろへ動くだけ', () => {
    expect(classifyJump(move({ oldFrom: 50, mapped: 55, newPos: 55, docChanged: true, remote: true }))).toBeNull();
  });
});

describe('classifyJump: 行の頭（J4）', () => {
  it('同じ行の途中から行頭へ（入力も操作もなし）は line', () => {
    expect(classifyJump(move({ oldFrom: 60, mapped: 60, newPos: 40, atLineStart: true }))).toEqual({ kind: 'line', extraTags: [] });
  });
  it('2つしか戻らないなら報告しない（IME の変換で少し戻る）', () => {
    expect(classifyJump(move({ oldFrom: 42, mapped: 42, newPos: 40, atLineStart: true }))).toBeNull();
  });
  it('行頭でない所へ戻るのは報告しない', () => {
    expect(classifyJump(move({ oldFrom: 60, mapped: 60, newPos: 45 }))).toBeNull();
  });
  it('本文の先頭は line ではなく doc', () => {
    expect(classifyJump(move({ oldFrom: 60, mapped: 60, newPos: 1, atLineStart: true }))?.kind).toBe('doc');
  });
  it('ほかの人の変更で、自分の段落が消えて行頭へ（remote, deleted）', () => {
    expect(classifyJump(move({ oldFrom: 60, mapped: 40, deletedAcross: true, newPos: 40, atLineStart: true, docChanged: true, remote: true })))
      .toEqual({ kind: 'line', extraTags: ['deleted'] });
  });
});

describe('classifyJump: 全部の組み合わせで成り立つこと', () => {
  const bools = [false, true];
  const all: CaretMove[] = [];
  for (const docChanged of bools) for (const intent of bools) for (const recentInput of bools) for (const remote of bools)
    for (const focused of bools) for (const deletedAcross of bools) for (const noMeta of bools) for (const atLineStart of bools)
      for (const [oldFrom, mapped, newPos] of [[60, 60, 1], [60, 60, 40], [60, 40, 40], [60, 62, 61], [5, 5, 1], [60, 1, 1]])
        all.push(move({ docChanged, intent, recentInput, remote, focused, deletedAcross, noMeta, atLineStart, oldFrom, mapped, newPos }));

  it('J1: doc が変わらず、わざと動かした直後なら、決して報告しない', () => {
    for (const m of all.filter(m => !m.docChanged && m.intent)) expect(classifyJump(m), JSON.stringify(m)).toBeNull();
  });
  it('前へ進んだ・動いていない（対応付けた位置以降）なら、消された場合を除いて報告しない', () => {
    for (const m of all.filter(m => m.newPos >= m.mapped && !m.deletedAcross)) expect(classifyJump(m), JSON.stringify(m)).toBeNull();
  });
  it('報告するなら、行き先は先頭か行頭', () => {
    for (const m of all) {
      const v = classifyJump(m);
      if (v?.kind === 'line') expect(m.atLineStart).toBe(true);
      if (v?.kind === 'doc') expect(m.newPos).toBeLessThanOrEqual(m.start + 12);
    }
  });
  it('deleted は、ここで打っていない変更で消されたときだけ。foreign は印も入力もない doc の変更だけ', () => {
    for (const m of all) {
      const v = classifyJump(m);
      if (v?.extraTags.includes('deleted')) expect(m.deletedAcross && m.docChanged && (m.remote || !m.recentInput || !m.focused)).toBe(true);
      if (v?.extraTags.includes('foreign')) expect(m.docChanged && m.noMeta && !m.recentInput).toBe(true);
    }
  });
});

describe('isSafeDetail: 新しい種類', () => {
  it('mu は名前だけ（文字や値は入らない形）', () => {
    expect(isSafeDetail('mu', 'c,+SPAN.grammarly-btn:x,-P,@style')).toBe(true);
    expect(isSafeDetail('mu', 'こんにちは')).toBe(false);
    expect(isSafeDetail('mu', 'c foo')).toBe(false);
  });
  it('sv は決まった名前だけ', () => {
    for (const d of ['ys', 'yo', 'ye', 'ds', 'do', 'de', 'id', 'join', 'sync', 'idb']) expect(isSafeDetail('sv', d)).toBe(true);
    expect(isSafeDetail('sv', 'x')).toBe(false);
  });
});
