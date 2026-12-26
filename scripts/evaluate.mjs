// Tests the engine on real survey answers. Everything is chosen on 80% of the people;
// the other 20% are used once, for the numbers in results/evaluation.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { dot, estimate, matchers, train } from '../src/engine.ts';
import { survey } from './data.mjs';

const PICKS = 5, FOLDS = 5, LAMBDAS = [3, 10, 30, 100, 300], REPEATS = 20;
const round = v => +v.toFixed(4), mean = a => a.reduce((s, v) => s + v, 0) / a.length;
function rng(seed) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), seed | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
}
const shuffle = (a, r) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };

const { head, rows } = await survey();
const first = head.indexOf('History'), names = head.slice(first, head.indexOf('Pets') + 1);
const art = [...head.slice(head.indexOf('Dance'), head.indexOf('Movies')), ...head.slice(head.indexOf('Horror'), first)];
const col = list => list.map(n => head.indexOf(n));
// a missing answer is filled with 3, the middle of the 1 to 5 scale
const read = cols => rows.map(r => cols.map(c => +r[c] || 3));
const hobby = read(col(names)), taste = read(col(art));
const liked = hobby.map(r => r.map(v => +(v >= 4)));
// people need enough likes that some stay hidden after PICKS are shown
const usable = rows.map((_, i) => i).filter(i => liked[i].reduce((a, b) => a + b) >= PICKS + 3);
const order = shuffle(usable, rng(1)), cut = Math.floor(order.length * 0.8), dev = order.slice(0, cut), test = order.slice(cut);

const showPicks = (person, r) => shuffle(names.map((_, j) => j).filter(j => liked[person][j]), r).slice(0, PICKS).sort((a, b) => a - b);

// share of the 5 suggested hobbies that the person really likes
function hobbyScores(scorer, people, seed) {
  const r = rng(seed);
  return people.map(p => mean(Array.from({ length: REPEATS }, () => {
    const picks = showPicks(p, r), s = scorer(picks);
    return mean(names.map((_, j) => j).filter(j => !picks.includes(j)).sort((a, b) => s[b] - s[a]).slice(0, 5).map(j => liked[p][j]));
  })));
}

const corr = (a, b) => { const x = mean(a), y = mean(b), u = a.map(v => v - x), v = b.map(w => w - y), d = Math.sqrt(dot(u, u) * dot(v, v)); return d ? dot(u, v) / d : 0; };
const centre = (table, people) => { const m = table[0].map((_, j) => mean(people.map(p => table[p][j]))); return table.map(r => r.map((v, j) => v - m[j])); };

// how alike a person and their 5 best matches are on answers the matcher never saw
function matchScores(match, people, base, seed) {
  const r = rng(seed), h = centre(hobby, base), t = centre(taste, base);
  const out = people.map(() => ({ hobbies: [], music_and_film: [] }));
  for (let k = 0; k < REPEATS; k++) {
    const picks = people.map(p => showPicks(p, r)), tie = people.map(() => r());
    people.forEach((p, a) => {
      const best = people.map((_, b) => b).filter(b => b !== a).map(b => [b, match(picks[a], picks[b])]).sort((x, y) => y[1] - x[1] || tie[x[0]] - tie[y[0]]).slice(0, 5);
      for (const [b] of best) {
        const hidden = names.map((_, j) => j).filter(j => !picks[a].includes(j) && !picks[b].includes(j));
        out[a].hobbies.push(corr(hidden.map(j => h[p][j]), hidden.map(j => h[people[b]][j])));
        out[a].music_and_film.push(corr(t[p], t[people[b]]));
      }
    });
  }
  return { hobbies: out.map(o => mean(o.hobbies)), music_and_film: out.map(o => mean(o.music_and_film)) };
}

function interval(values) {
  const r = rng(9), m = Array.from({ length: 2000 }, () => mean(values.map(() => values[Math.floor(r() * values.length)]))).sort((a, b) => a - b);
  return { mean: round(mean(values)), ci: [round(m[49]), round(m[1949])] };
}
const paired = (a, b) => interval(a.map((v, i) => v - b[i]));

// 1. choose lambda and the matcher on the development people only
const folds = Array.from({ length: FOLDS }, (_, f) => [dev.filter((_, i) => i % FOLDS !== f), dev.filter((_, i) => i % FOLDS === f)]);
const cv = {};
for (const l of LAMBDAS) cv[l] = round(mean(folds.flatMap(([tr, va], f) => { const m = train(tr.map(p => liked[p]), l); return hobbyScores(p => estimate(m, p), va, 100 + f); })));
const lambda = +Object.entries(cv).sort((a, b) => b[1] - a[1])[0][0];
const cvMatch = {};
for (const [n, make] of Object.entries(matchers)) cvMatch[n] = round(mean(folds.flatMap(([tr, va], f) => matchScores(make(train(tr.map(p => liked[p]), lambda)), va, tr, 200 + f).hobbies)));
const matcher = Object.entries(cvMatch).sort((a, b) => b[1] - a[1])[0][0];

// 2. one look at the held-out people
const model = train(dev.map(p => liked[p]), lambda);
const rec = hobbyScores(p => estimate(model, p), test, 300), pop = hobbyScores(() => model.popularity, test, 300);
const noise = rng(5), rand = hobbyScores(() => names.map(() => noise()), test, 300);
const m = Object.fromEntries(Object.entries({ 'Random people': () => () => 0, ...matchers }).map(([n, make]) => [n, matchScores(make(model), test, dev, 400)]));
const result = {
  survey: { people: rows.length, usable: usable.length, development: dev.length, test: test.length, hobbies: names.length, picks_shown: PICKS },
  chosen: { lambda, matcher }, cross_validation: { lambda: cv, matcher: cvMatch },
  suggestions: { 'Random hobbies': interval(rand), 'Most popular hobbies': interval(pop), 'This engine': interval(rec), 'Engine minus popular': paired(rec, pop) },
  matches: Object.fromEntries(Object.entries(m).map(([n, s]) => [n, { hidden_hobbies: interval(s.hobbies), music_and_film: interval(s.music_and_film) }])),
  chosen_minus_in_common: { hidden_hobbies: paired(m[matcher].hobbies, m['Hobbies in common'].hobbies), music_and_film: paired(m[matcher].music_and_film, m['Hobbies in common'].music_and_film) },
};

// 3. the app's model uses everyone; it holds averages only, no one's answers
const final = train(liked, lambda);
// what a match percentage means: 80% is more alike than 80% of random pairs from the survey, each showing 5 hobbies
const r = rng(7), alike = matchers[matcher](final), pairs = Array.from({ length: 20000 }, () => {
  const a = Math.floor(r() * usable.length), b = (a + 1 + Math.floor(r() * (usable.length - 1))) % usable.length;
  return alike(showPicks(usable[a], r), showPicks(usable[b], r));
}).sort((a, b) => a - b);
const scale = Array.from({ length: 101 }, (_, i) => round(pairs[Math.min(pairs.length - 1, Math.floor(i / 100 * pairs.length))]));
const shipped = { hobbies: names, matcher, lambda, popularity: final.popularity.map(round), link: final.link.map(r => r.map(round)), scale,
  tested: { engine: result.suggestions['This engine'].mean, popular: result.suggestions['Most popular hobbies'].mean, random: result.suggestions['Random hobbies'].mean, match: result.matches[matcher].hidden_hobbies.mean } };
for (const [file, data] of [['results/evaluation.json', result], ['data/model.json', shipped]]) {
  const path = new URL(`../${file}`, import.meta.url), text = JSON.stringify(data, null, file.startsWith('data') ? 0 : 1) + '\n';
  if (process.argv.includes('--check')) {
    if (readFileSync(path, 'utf8') !== text) { console.error(`${file} does not match a fresh run`); process.exit(1); }
    console.log(`${file} matches a fresh run exactly`);
  } else writeFileSync(path, text);
}
if (!process.argv.includes('--check')) console.log(JSON.stringify(result, null, 1).replace(/\n\s+(?=[-\d\]])/g, ' '));
