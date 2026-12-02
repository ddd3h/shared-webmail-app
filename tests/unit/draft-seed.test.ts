// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { pickCollabSeed } from '@/lib/collab/draft-seed';

const base = { shared: true, carry: null, legacy: null, initialBody: '', hasDraftId: false };

describe('pickCollabSeed', () => {
  it('not a shared editor: nothing, whatever else is set', () => {
    expect(pickCollabSeed({ ...base, shared: false, carry: 'c', legacy: 'l', initialBody: 'i' })).toBeNull();
  });
  it('priority: carry, then legacy, then initial body', () => {
    expect(pickCollabSeed({ ...base, carry: 'c', legacy: 'l', initialBody: 'i' })).toBe('c');
    expect(pickCollabSeed({ ...base, legacy: 'l', initialBody: 'i' })).toBe('l');
    expect(pickCollabSeed({ ...base, initialBody: 'i' })).toBe('i');
  });
  it('the initial body counts only while the draft has no id', () => {
    expect(pickCollabSeed({ ...base, initialBody: 'i', hasDraftId: true })).toBeNull();
  });
  it('an empty carry string is still a carry (it wins over legacy)', () => {
    expect(pickCollabSeed({ ...base, carry: '', legacy: 'l' })).toBe('');
  });
  it('nothing set: null', () => {
    expect(pickCollabSeed(base)).toBeNull();
  });
});
