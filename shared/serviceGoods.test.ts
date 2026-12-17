// The rules the goods beneath a Service bill by, read on their own.
//
// Every figure here is written by hand from the rule the ticket states — the Service Type
// decides the default, and a part cannot be billed beneath a good that is not — so a change that
// makes the app disagree with that sentence fails here rather than agreeing with itself.

import { describe, expect, it } from 'vitest';
import {
  componentsLockedOutOfPrice,
  goodComponentBills,
  includeInPriceByDefault,
  withComponentsFollowingPrice,
  withIncludeInPrice,
} from './serviceGoods.ts';

/** A good as the draft holds one, as far as its billing state goes. */
function good(inTotal: boolean, components: Array<{ in_total: boolean }>) {
  return { in_total: inTotal, components };
}

describe('a good beneath a Service, billed', () => {
  it('starts out of the price beneath an All-inclusive amount, and in it beneath a Labor one', () => {
    // An All-inclusive amount already covers the workers and the products (GLOSSARY).
    expect(includeInPriceByDefault('inclusive')).toBe(false);
    // A Labor amount covers a worker's time alone, so the goods are outside it.
    expect(includeInPriceByDefault('labor')).toBe(true);
  });

  it('locks every part out of the price the moment the good comes out of it', () => {
    const priced = good(true, [{ in_total: true }, { in_total: false }]);
    const unpriced = withIncludeInPrice(priced, false);
    expect(unpriced.in_total).toBe(false);
    expect(unpriced.components.map((component) => component.in_total)).toEqual([false, false]);
  });

  it('leaves the parts as they were marked when the good goes back into the price', () => {
    const priced = good(true, [{ in_total: true }, { in_total: false }]);
    const moved = withIncludeInPrice(withIncludeInPrice(priced, false), true);
    expect(moved.in_total).toBe(true);
    // The lock emptied them, and moving the good back in does not invent a state nobody chose.
    expect(moved.components.map((component) => component.in_total)).toEqual([false, false]);
  });

  it('bills a part only inside a good that is billed, and only when the part is marked', () => {
    expect(goodComponentBills(true, true)).toBe(true);
    expect(goodComponentBills(true, false)).toBe(false);
    expect(goodComponentBills(false, true)).toBe(false);
    expect(goodComponentBills(false, false)).toBe(false);
  });

  it('hands a good back with its parts where its own price puts them', () => {
    // A draft can arrive holding a part marked charged beneath a good that is not — the shape a
    // copy of an old quote will bring. What the window closes on says what it bills.
    const carried = withComponentsFollowingPrice(good(false, [{ in_total: true }]));
    expect(carried.in_total).toBe(false);
    expect(carried.components.map((component) => component.in_total)).toEqual([false]);

    // A good that is billed keeps every answer it was given.
    const billed = withComponentsFollowingPrice(good(true, [{ in_total: true }, { in_total: false }]));
    expect(billed.in_total).toBe(true);
    expect(billed.components.map((component) => component.in_total)).toEqual([true, false]);
  });

  it('says a good outside the price locks its parts, and one inside it does not', () => {
    expect(componentsLockedOutOfPrice(false)).toBe(true);
    expect(componentsLockedOutOfPrice(true)).toBe(false);
  });
});
