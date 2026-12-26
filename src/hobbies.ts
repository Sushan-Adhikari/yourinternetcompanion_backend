import modelFile from '../data/model.json' with { type: 'json' };
import { matchers, recommend } from './engine.ts';
import type { Category, Interest } from './types.ts';

export const model = modelFile;
const NAMES: [string, Category][] = [
  ['History', 'Culture'], ['Psychology', 'Science'], ['Politics', 'Culture'], ['Mathematics', 'Science'], ['Physics', 'Science'], ['Being online', 'Tech'],
  ['Computers', 'Tech'], ['Business', 'Culture'], ['Biology', 'Science'], ['Chemistry', 'Science'], ['Reading', 'Culture'], ['Geography', 'Science'],
  ['Foreign languages', 'Culture'], ['Medicine', 'Science'], ['Law', 'Culture'], ['Cars', 'Tech'], ['Art exhibitions', 'Art'], ['Religion', 'Culture'],
  ['The outdoors', 'Outdoors'], ['Dancing', 'Music'], ['Playing music', 'Music'], ['Writing', 'Art'], ['Casual sport', 'Sport'], ['Competitive sport', 'Sport'],
  ['Gardening', 'Outdoors'], ['Celebrity news', 'Lifestyle'], ['Shopping', 'Lifestyle'], ['Technology', 'Tech'], ['Theatre', 'Art'],
  ['Hanging out with friends', 'Lifestyle'], ['Adrenaline sports', 'Sport'], ['Pets', 'Lifestyle'],
];
/** The 32 hobbies people were asked about in the survey, in the model's order. */
export const HOBBIES: Interest[] = NAMES.map(([name, category], hobby) => ({ id: `h${hobby}`, name, category, hobby }));

const alike = matchers[model.matcher](model);
/** How alike two lists of hobbies are, as the share of random pairs from the survey that are less alike. */
export function matchPercent(a: number[], b: number[]) {
  if (!a.length || !b.length) return undefined;
  const s = alike(a, b), above = model.scale.findIndex(v => v > s);
  return Math.min(99, Math.max(1, above < 0 ? 99 : above - 1));
}
export const suggest = (picks: number[], count = 4) =>
  recommend(model, picks, count).map(r => ({ interest: HOBBIES[r.hobby], because: r.because === undefined ? undefined : HOBBIES[r.because].name }));
