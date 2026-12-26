// Downloads the Young People Survey (1,010 people, 2013) and checks it is the expected file.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const URL_ = 'https://raw.githubusercontent.com/Gorana94/IP-YoungPeopleSurvey/39742a5be2/podaci/responses.csv';
const SHA256 = 'e6b2297a06292c439f58d33ea11e35d154dbe4ebdad0e2bff032ddf07d14af01';
const FILE = new URL('../data/raw/responses.csv', import.meta.url);

export async function survey() {
  if (!existsSync(FILE)) {
    mkdirSync(new URL('.', FILE), { recursive: true });
    const res = await fetch(URL_);
    if (!res.ok) throw new Error(`Download failed: ${res.status}`);
    writeFileSync(FILE, Buffer.from(await res.arrayBuffer()));
  }
  const text = readFileSync(FILE);
  const hash = createHash('sha256').update(text).digest('hex');
  if (hash !== SHA256) throw new Error(`Unexpected file contents: ${hash}`);
  const [head, ...rows] = text.toString('utf8').trim().split(/\r?\n/).map(line =>
    [...line.matchAll(/("([^"]*)"|[^,]*)(,|$)/g)].map(m => m[2] ?? m[1]));
  return { head, rows };
}

if (process.argv[1]?.endsWith('data.mjs')) {
  const { rows } = await survey();
  console.log(`${rows.length} people, checksum matches`);
}
