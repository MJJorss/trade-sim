// Size level: made-up test values (not any real system's), checking each layer's behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ladder, breaker, peakCut, sizeLevel, levelWords } from '../../js/sizing.js';

const Z = { mult: [1, 0.6, 0.3], bound: [2, 5], k: [1, 1], ma_days: 4, confirm_days: 2, sigma_days: 4,
            fast_days: 3, fast_pct: -4, dd_trigger: 0.9, dd_cut: 0.5 };
const snaps = bases => bases.map(b => [b, b]);

test('ladder: drops at once, steps back up only after confirm days', () => {
  assert.equal(ladder(Z, snaps([100, 100, 100, 100]), 100, 0), 0);
  // average 99.25, base 97: 2.3% below → step 1 straight away
  assert.equal(ladder(Z, snaps([100, 100, 100, 97]), 97, 0), 1);
  // average 98.5, base 94: 4.6% below → still step 1; 6%+ below → step 2
  assert.equal(ladder(Z, snaps([100, 100, 100, 94]), 94, 0), 1);
  assert.equal(ladder(Z, snaps([100, 100, 100, 90]), 90, 0), 2);
  // back above: one step at a time, and only when the last two days clear the line
  assert.equal(ladder(Z, snaps([100, 100, 100, 100]), 100, 2), 1);
  assert.equal(ladder(Z, snaps([100, 100, 90, 100]), 100, 2), 2);     // one day above is not enough
});

test('breaker: one step deeper after a fast fall in equity', () => {
  const s = [[100, 100], [100, 99], [100, 97], [100, 95]];
  assert.deepEqual([breaker(Z, s, 0).on, breaker(Z, s, 0).tier], [true, 1]);
  assert.equal(breaker(Z, s, 2).tier, 2);                              // no deeper than the last step
  assert.equal(breaker(Z, [[100, 100], [100, 98]], 0).on, false);
});

test('peak cut: halves size at or under the trigger, until a new high', () => {
  assert.equal(peakCut(Z, snaps([100, 120, 110]), 108).mult, 0.5);
  assert.equal(peakCut(Z, snaps([100, 120, 110]), 109).mult, 1);
});

test('size level: layers multiply; no sizing block means full size', () => {
  const lv = sizeLevel(Z, [[120, 120], [100, 100], [100, 100], [100, 100], [100, 100], [96, 94]], 96, 0);
  assert.equal(lv.tier, 1);
  assert.equal(lv.breaker, true);                                      // equity fell 6% over 3 days too
  assert.equal(lv.mult, 0.3 * 0.5);
  assert.deepEqual(levelWords(lv).why.length >= 2, true);
  assert.equal(sizeLevel(undefined, [], 100, 0).mult, 1);
  assert.equal(levelWords({ mult: 1, step: 0 }).name, 'full size');
});
