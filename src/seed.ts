// The sample people and what they posted, so a new visitor does not arrive at an empty site.
// The first three people and their posts and events come from the 2025 version of the app. All of them are invented.
import peopleFile from '../data/people.json' with { type: 'json' };
import { blank, circlesFor, type Doc, type EventDoc, type Person, type PostDoc, type Store, type StoryDoc } from './community.ts';
import { HOBBIES } from './hobbies.ts';

const MINUTE = 60e3, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const FIRST: { id: string; name: string; location: string; bio: string; likes: string[]; tags: string[]; circles: string[]; verified?: boolean }[] = [
  { id: 'sarah', name: 'Sarah Chen', location: 'San Jose', bio: 'UI/UX designer. I love minimal architecture and urban sketching.', likes: ['Art exhibitions', 'Writing', 'Reading', 'The outdoors', 'Theatre'], tags: ['Photography', 'Pottery', 'Astrophotography'], circles: ['General', 'Art', 'Photography', 'Science'], verified: true },
  { id: 'marcus', name: 'Marcus Johnson', location: 'Oakland', bio: 'Music producer and trail runner.', likes: ['Playing music', 'Competitive sport', 'The outdoors', 'Hanging out with friends'], tags: ['Jazz', 'Trail running'], circles: ['General', 'Music', 'Sport', 'Food'] },
  { id: 'elara', name: 'Elara Vane', location: 'Remote', bio: 'Frontend developer, looking for people to learn with.', likes: ['Computers', 'Being online', 'Technology', 'Mathematics', 'Physics'], tags: ['React Native', 'Quantum computing'], circles: ['General', 'Tech', 'Science'], verified: true },
];

export function seed(store: Store, now: number) {
  const add = (id: string, name: string, more: Partial<Person>, days: number) => store.put('people', { ...blank(`s-${id}`, `${id}.sample`, name, now - days * DAY), sample: true, isNew: false, coins: 0, ...more } as Person);
  FIRST.forEach((p, i) => add(p.id, p.name, { location: p.location, bio: p.bio, hobbies: p.likes.map(n => HOBBIES.findIndex(h => h.name === n)).sort((a, b) => a - b), tags: p.tags, circles: p.circles, verified: !!p.verified }, 40 - i));
  const crowd = peopleFile.map((p, i) => {
    const id = p.name.toLowerCase(), names = p.picks.map(h => HOBBIES[h].name);
    add(id, p.name, { location: p.town, hobbies: p.picks, circles: ['General', ...circlesFor(p.picks)].slice(0, 4), bio: [`Mostly ${low(names[0])} and ${low(names[1])}.`, `${names[2]} on weekdays, ${low(names[0])} at the weekend.`, `Looking for people who enjoy ${low(names[1])}.`, `Ask me about ${low(names[3])}.`][i % 4] }, 3 + (i % 30));
    return `s-${id}`;
  });
  const some = (from: number, count: number) => Array.from({ length: count }, (_, i) => crowd[(from * 7 + i * 11) % crowd.length]);

  let n = 0;
  const post = (author: string, circle: string, text: string, hours: number, likes: number, comments: [string, string, number][] = [], more: Partial<PostDoc> = {}) => {
    const at = now - hours * HOUR, i = n++;
    store.put('posts', { id: `sample-post-${i}`, author: `s-${author}`, circle, text, at, likes: some(i, likes), boostedUntil: 0,
      comments: comments.map(([who, what, after], k) => ({ id: `sample-comment-${i}-${k}`, author: `s-${who}`, text: what, at: at + after * MINUTE })), ...more } as PostDoc);
  };
  post('elara', 'Tech', 'Just launched my new personal site using React and Three.js! It loads twice as fast as the old one. 🚀 #webdev #react', 2, 14, [['sarah', 'This looks stunning! Are you using React Three Fiber?', 40], ['marcus', 'Great work! The lighting is perfect.', 75]], { image: 'sample:laptop' });
  post('sarah', 'Art', 'Found an amazing spot for urban sketching in downtown San Jose. Anyone want to join me this weekend? 🎨 #sketching', 4, 9, [['alina', 'I would love to! Is it beginner friendly?', 30]]);
  post('marcus', 'Music', 'Which DAW do you prefer for hip-hop production?', 6, 5, [], { poll: { question: 'Best DAW?', options: [['Ableton Live', 1, 11], ['FL Studio', 2, 7], ['Logic Pro', 5, 3]].map(([text, from, count]) => ({ text: text as string, votes: some(from as number, count as number) })) } });
  // every sample person votes once
  const poll = store.get<PostDoc>('posts', 'sample-post-2')!, voted = new Set<string>();
  for (const o of poll.poll!.options) o.votes = o.votes.filter(v => !voted.has(v) && voted.add(v));
  store.put('posts', poll);
  post('marcus', 'Music', 'Finally finished my new track, going for a lo-fi vibe this time. It needs some feedback on the bassline. #lofi #feedback', 9, 6, [['bibek', 'Send it over, I have good headphones and no shame.', 50]]);
  post('sarah', 'Photography', 'Dunes at last light. Waited two hours for the wind to stop. #goldenhour', 22, 17, [['tenzin', 'Worth the wait.', 90], ['nima', 'What lens was this?', 130]], { image: 'sample:dunes' });
  post('pasang', 'Outdoors', 'Is the trail from Dhulikhel to Namobuddha dry enough for running shoes this week? #trails', 26, 4, [['gita', 'Walked it on Saturday. Dry, apart from the last bit of forest.', 60]]);
  post('shreya', 'Books', 'I keep a list of books people pressed into my hands. What is the last one you gave to a friend? #recommendations', 31, 8, [['roshan', 'Palpasa Café. I have bought it four times now.', 45], ['usha', 'Anything by Parijat.', 200]]);
  post('milan', 'Food', 'Third try at sourdough and it finally rose. The secret was patience, which is annoying. #baking', 47, 11, [['marcus', 'Come to the beginners’ class and tell the others!', 20]]);
  post('ramesh', 'Science', 'Clear sky tonight. Saturn is easy to find even from the middle of town. #nightsky', 52, 10, [], { image: 'sample:stars' });
  post('suman', 'Sport', 'We are two people short for futsal on Friday evenings. All levels, honestly, look at us. #futsal', 70, 5);
  post('aarati', 'General', 'New here. What is the smallest hobby you have? Mine is collecting bus tickets.', 80, 12, [['elara', 'Naming my houseplants after mathematicians.', 35], ['sagar', 'Ranking tea shops. The list is private.', 60]]);
  post('kritika', 'Tech', 'What should a first programming project be? #beginners', 96, 7, [['elara', 'Something you will use tomorrow. Mine was a timer for boiling eggs.', 25]]);

  const event = (host: string, title: string, weekday: number, hour: number, location: string, image: string, category: string, text: string, going: number, i: number) => {
    const start = new Date(now); start.setHours(hour, 0, 0, 0); start.setDate(start.getDate() + ((weekday - start.getDay() + 7) % 7 || 7));
    store.put('events', { id: `sample-event-${i}`, title, start: start.getTime(), location, image: image && `sample:${image}`, category, text, host: `s-${host}`, going: some(20 + i, going), weekly: true } as EventDoc);
  };
  event('sarah', 'Golden Gate sunset photo walk', 6, 17, 'Baker Beach, San Francisco', 'dunes', 'Art', 'Join us for a golden hour session. Bring a tripod if you have one.', 12, 0);
  event('elara', 'React developers meetup', 3, 18, 'TechHub Downtown', 'desk', 'Tech', 'Discussing React Server Components, with time for questions at the end.', 19, 1);
  event('marcus', 'Sourdough starters for beginners', 0, 10, 'The Community Kitchen', 'food', 'Food', 'Learn the basics of fermentation and baking. You take a starter home.', 8, 2);
  event('sarah', 'Night sky watching', 5, 21, 'Griffith Observatory', 'stars', 'Science', 'Telescopes provided. Let’s find Saturn!', 15, 3);
  event('suman', 'Friday futsal', 5, 18, 'Dhulikhel', '', 'Sport', 'Two teams, one ball, all levels.', 9, 4);
  event('bimala', 'Open jam session', 6, 15, 'Patan, Lalitpur', '', 'Music', 'Bring an instrument or just listen.', 11, 5);

  ([['sarah', 'dunes', 2], ['marcus', 'city', 5], ['elara', 'laptop', 9]] as const).forEach(([who, image, hours]) => store.put('stories', { id: `sample-story-${who}`, author: `s-${who}`, image: `sample:${image}`, at: now - hours * HOUR, seen: [] } as StoryDoc));
}
const low = (s: string) => s[0].toLowerCase() + s.slice(1);
export type { Doc };
