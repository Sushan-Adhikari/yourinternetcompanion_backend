// Invents the people shown in the demo. Names and towns are made up; hobbies are drawn
// from the same averages the engine learned, so the group has realistic tastes.
import { readFileSync, writeFileSync } from 'node:fs';
import { estimate } from '../src/engine.ts';

const model = JSON.parse(readFileSync(new URL('../data/model.json', import.meta.url)));
const FIRST = 'Aarati Aayush Abhishek Alina Anil Anjali Ashmita Asim Bibek Bimala Binod Deepa Dikshya Dipesh Gita Hari Isha Jeevan Kabita Kiran Kritika Kushal Laxmi Manish Manisha Milan Nabin Namrata Nima Niraj Nisha Pasang Pemba Prabin Prakriti Pratik Puja Rabin Ramesh Reshma Rojina Roshan Sabina Sagar Samjhana Sandesh Sarita Saroj Shreya Smriti Subash Sujata Suman Sunita Tashi Tenzin Ujjwal Usha Yangji Yubraj'.split(' ');
const TOWNS = ['Banepa', 'Bharatpur', 'Bhaktapur', 'Biratnagar', 'Butwal', 'Dharan', 'Dhulikhel', 'Kathmandu', 'Lalitpur', 'Pokhara'];
let seed = 2026;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), seed | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };

const people = FIRST.map(name => {
  const picks = [], want = 4 + Math.floor(rnd() * 4);
  while (picks.length < want) {
    // rarer hobbies get a lift, because people list what sets them apart
    const w = estimate(model, picks).map((v, j) => (picks.includes(j) ? 0 : Math.max(0.02, v) / Math.sqrt(model.popularity[j])));
    let r = rnd() * w.reduce((a, b) => a + b, 0);
    picks.push(w.findIndex(v => (r -= v) <= 0));
  }
  return { name, town: TOWNS[Math.floor(rnd() * TOWNS.length)], picks: picks.sort((a, b) => a - b) };
});
writeFileSync(new URL('../data/people.json', import.meta.url), JSON.stringify(people).replace(/\},/g, '},\n') + '\n');
console.log(`${people.length} invented people`);
