// Matching and recommendation. The app, the server and the evaluation all use this file.

export interface Model { popularity: number[]; link: number[][] }
type Matcher = (model: Model) => (a: number[], b: number[]) => number;

export const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i], 0);
const cosine = (a: number[], b: number[]) => { const n = Math.sqrt(dot(a, a) * dot(b, b)); return n ? dot(a, b) / n : 0; };

function invert(m: number[][]) {
  const n = m.length, a = m.map((r, i) => [...r, ...r.map((_, j) => +(i === j))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c];
    for (let j = 0; j < 2 * n; j++) a[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = a[r][c]; if (f) for (let j = 0; j < 2 * n; j++) a[r][j] -= f * a[c][j]; }
  }
  return a.map(r => r.slice(n));
}

/**
 * Learns how much liking hobby i raises or lowers the chance of liking hobby j, holding the others fixed
 * (EASE, Steck 2019, on centred data). `likes` has one row per person, with 1 where they like the hobby.
 */
export function train(likes: number[][], lambda: number): Model {
  const n = likes.length, k = likes[0].length;
  const popularity = Array.from({ length: k }, (_, j) => likes.reduce((s, r) => s + r[j], 0) / n);
  const g: number[][] = Array.from({ length: k }, () => new Array(k).fill(0));
  for (const r of likes) {
    const c = r.map((v, j) => v - popularity[j]);
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) g[i][j] += c[i] * c[j];
  }
  for (let i = 0; i < k; i++) g[i][i] += lambda;
  const p = invert(g);
  return { popularity, link: p.map((r, i) => r.map((v, j) => (i === j ? 0 : -v / p[j][j]))) };
}

/** Estimated chance of liking each hobby, given the ones picked. */
export function estimate(model: Model, picks: number[]) {
  return model.popularity.map((pop, j) => pop + picks.reduce((s, i) => s + model.link[i][j], 0));
}

export function recommend(model: Model, picks: number[], count = 5) {
  return estimate(model, picks)
    .map((score, j) => ({ hobby: j, score, because: picks.filter(i => model.link[i][j] > 0.02).sort((a, b) => model.link[b][j] - model.link[a][j])[0] as number | undefined }))
    .filter(r => !picks.includes(r.hobby)).sort((a, b) => b.score - a.score).slice(0, count);
}

const rarity = (model: Model) => model.popularity.map(p => Math.log(1 / Math.max(p, 0.01)));

/** Each method scores how alike two lists of picks are. */
export const matchers: Record<string, Matcher> = {
  'Hobbies in common': () => (a, b) => a.filter(i => b.includes(i)).length,
  'Rare hobbies count more': model => {
    const w = rarity(model), size = (a: number[]) => Math.sqrt(a.reduce((s, i) => s + w[i] ** 2, 0));
    return (a, b) => a.filter(i => b.includes(i)).reduce((s, i) => s + w[i] ** 2, 0) / (size(a) * size(b));
  },
  'Common hobbies plus related ones': model => {
    const cache = new Map<string, number[]>();
    const taste = (picks: number[]) => {
      const key = picks.join();
      if (cache.size > 5000) cache.clear();
      if (!cache.has(key)) cache.set(key, model.popularity.map((p, j) => (picks.includes(j) ? 1 - p : picks.reduce((s, i) => s + model.link[i][j], 0))));
      return cache.get(key)!;
    };
    return (a, b) => cosine(taste(a), taste(b));
  },
};
