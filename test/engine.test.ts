import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { matchPercent } from '../src/hobbies.ts';
import { estimate, matchers, recommend, train } from '../src/engine.ts';

const load = (f: string) => JSON.parse(readFileSync(new URL(`../data/${f}`, import.meta.url)));
const model = load('model.json'), people: { name: string; picks: number[] }[] = load('people.json');

test('learns that two hobbies go together', () => {
  // 0 and 1 always come as a pair, 2 is independent of both
  const rows = Array.from({ length: 200 }, (_, i) => [i % 2, i % 2, +(i % 4 < 2)]);
  const m = train(rows, 1);
  assert.ok(m.link[0][1] > 0.9 && Math.abs(m.link[0][2]) < 0.05);
  assert.ok(estimate(m, [0])[1] > m.popularity[1]);
});

test('never suggests a hobby that is already picked', () => {
  for (const p of people) for (const r of recommend(model, p.picks, 10)) assert.ok(!p.picks.includes(r.hobby));
});

test('every matcher is symmetric and prefers an identical list', () => {
  for (const make of Object.values(matchers)) {
    const f = make(model);
    for (const a of people.slice(0, 15)) for (const b of people.slice(15, 30)) {
      assert.ok(Math.abs(f(a.picks, b.picks) - f(b.picks, a.picks)) < 1e-12);
      assert.ok(f(a.picks, a.picks) >= f(a.picks, b.picks) - 1e-12);
    }
  }
});

test('demo people have 4 to 7 different, valid hobbies', () => {
  for (const p of people) {
    assert.equal(new Set(p.picks).size, p.picks.length);
    assert.ok(p.picks.length >= 4 && p.picks.length <= 7 && p.picks.every(i => i >= 0 && i < model.hobbies.length));
  }
});

test('match percentages follow the survey scale', () => {
  const scores = people.flatMap((a, i) => people.slice(i + 1).map(b => matchPercent(a.picks, b.picks)!));
  assert.ok(scores.every(s => Number.isInteger(s) && s >= 1 && s <= 99));
  assert.equal(matchPercent([0, 1, 2], [0, 1, 2]), 99);
  assert.equal(matchPercent([], [1, 2, 3]), undefined);
  assert.ok(model.scale.every((v: number, i: number, a: number[]) => !i || v >= a[i - 1]));
});
