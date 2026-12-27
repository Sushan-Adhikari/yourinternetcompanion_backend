// Every rule of the community in one place: accounts, posts, circles, events, messages, coins and moderation.
// It keeps its data in whatever Store it is given. worker.ts gives it SQLite on a server,
// and the web app can give it the browser's own storage, so the demo works without a server.
import { cleanCode, random, recoveryCode, sha } from './crypto.ts';
import { HOBBIES, matchPercent, suggest } from './hobbies.ts';
import { seed } from './seed.ts';
import type { AdminUser, Author, Badge, Category, Chat, Circle, Event, Interest, Language, Live, Me, Message, Note, NoteType, Overview, PlatformSettings, Post, Report, SearchResults, Settings, Stats, Status, Story, Suggestion, User } from './types.ts';

export type { Live };
export interface Doc { id: string }
export interface Store {
  all<T extends Doc>(kind: string): T[];
  get<T extends Doc>(kind: string, id: string): T | undefined;
  put(kind: string, doc: Doc): void;
  drop(kind: string, id: string): void;
  /** Keeps a picture and returns the address the app can show it from. */
  keepPicture(dataUrl: string): string;
  dropPicture(address: string): void;
}
export interface Request { method: string; path: string; body?: unknown; token?: string | null; from?: string }
export interface Options {
  send?: (to: string | null, data: Live, about?: string) => void;
  online?: () => Set<string>;
  now?: () => number;
  later?: (ms: number, fn: () => void) => void;
  /** Usernames that run the site. With 'first', the first person to sign up does (used for the copy inside a browser). */
  admins?: string[] | 'first';
  signUpsPerHour?: number;
  pictures?: boolean;
}

export interface Person extends Doc {
  username: string; name: string; avatar: string; bio: string; location: string; hobbies: number[]; tags: string[];
  salt: string; hash: string; recovery: string; joined: number; active: number; language: Language;
  points: number; coins: number; coinDay: string; circles: string[]; saved: string[]; hidden: string[]; passed: string[];
  days: Record<string, number>; pointDay?: { day: string; points: number }; settings: Settings; verified: boolean; asked?: { note: string; at: number };
  admin: boolean; suspended: boolean; warnings: number; sample: boolean; isNew: boolean;
}
export interface PostDoc extends Doc { author: string; text: string; image?: string; circle: string; at: number; likes: string[]; comments: { id: string; author: string; text: string; at: number }[]; poll?: { question: string; options: { text: string; votes: string[] }[] }; boostedUntil: number }
export interface StoryDoc extends Doc { author: string; image: string; at: number; seen: string[] }
export interface EventDoc extends Doc { title: string; start: number; location: string; image: string; category: string; text: string; host: string; going: string[]; weekly: boolean }
export interface LinkDoc extends Doc { from: string; to: string; state: 'asked' | 'friends' | 'blocked'; at: number }
interface MessageDoc extends Doc, Message { hiddenFor: string[] }
interface NoteDoc extends Doc { to: string; type: NoteType; from?: string; text: string; at: number; read: boolean; link?: string }
interface ReportDoc extends Doc { kind: Report['kind']; target: string; about: string; author?: string; reason: string; more: string; by: string; at: number; status: Report['status'] }

const HOUR = 3600e3, DAY = 24 * HOUR;
const BOOST = 50, DAILY_COINS = 20, DAILY_POINTS = 200, LEVEL = 100, PAGE = 10;
export const CATEGORIES = ['Art', 'Tech', 'Music', 'Outdoors', 'Science', 'Sport', 'Food'];
export const CIRCLES: Record<string, string> = {
  General: 'Say hello, ask anything, and find the right circle.',
  Photography: 'Cameras, phones, light, and the pictures you took this week.',
  Tech: 'Things you build, break and fix.',
  Art: 'Drawing, pottery, design and exhibitions.',
  Music: 'What you play and what you listen to.',
  Outdoors: 'Trails, camping and weekend trips.',
  Science: 'From the night sky to the lab bench.',
  Books: 'What you are reading and what to read next.',
  Sport: 'Games, training and finding a team.',
  Food: 'Recipes, baking and good places to eat.',
};
const LANGUAGES = ['en-US', 'en-GB', 'es', 'fr', 'hi', 'ne'];
const NOTES: NoteType[] = ['like', 'comment', 'connect', 'gift', 'event', 'system'];
const REASONS = ['Spam or misleading', 'Harassment or bullying', 'Hate speech', 'Inappropriate content', 'Other'];
const BADGES: (Badge & { earned: (n: { friends: number; hosted: number; posts: number; comments: number; hobbies: number }) => boolean })[] = [
  { id: 'hello', name: 'First words', icon: '👋', description: 'Shared a first post', earned: n => n.posts > 0 },
  { id: 'butterfly', name: 'Social butterfly', icon: '🦋', description: 'Connected with 5 people', earned: n => n.friends >= 5 },
  { id: 'host', name: 'Event host', icon: '🎤', description: 'Hosted an event', earned: n => n.hosted > 0 },
  { id: 'talker', name: 'Good company', icon: '💬', description: 'Wrote 10 comments', earned: n => n.comments >= 10 },
  { id: 'curious', name: 'Curious', icon: '🧭', description: 'Picked 8 or more hobbies', earned: n => n.hobbies >= 8 },
];

/** A mistake the person can fix. `field` is the box it belongs to. */
export class Problem extends Error {
  field: string; status: number;
  constructor(message: string, field = '', status = 400) { super(message); this.field = field; this.status = status; }
}
const missing = (what: string) => new Problem(`This ${what} no longer exists.`, '', 404);

// ---- checking what people type ----

type Body = Record<string, unknown>;
function words(v: unknown, field: string, most: number, need?: string) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (s.length > most) throw new Problem(`Use ${most} characters or fewer.`, field);
  if (need && !s) throw new Problem(need, field);
  return s;
}
const line = (v: unknown, field: string, most: number, need?: string) => words(v, field, most, need).replace(/\s+/g, ' ');
const oneOf = (v: unknown, list: string[], what: string) => { if (typeof v !== 'string' || !list.includes(v)) throw new Problem(`Choose a ${what} from the list.`, what); return v; };
const list = (v: unknown) => (Array.isArray(v) ? v : []);
function username(v: unknown) {
  const u = String(v ?? '').trim().toLowerCase();
  if (!/^[a-z0-9_.]{3,20}$/.test(u)) throw new Problem('Use 3 to 20 letters, numbers, dots or underscores.', 'username');
  return u;
}
const key = (v: unknown) => { if (typeof v !== 'string' || !/^[0-9a-f]{64}$/.test(v)) throw new Problem('The password was not sent correctly.', 'password'); return v; };
function interests(v: unknown) {
  const hobbies = new Set<number>(), tags = new Map<string, string>();
  for (const i of list(v).slice(0, 60) as Partial<Interest>[]) {
    if (Number.isInteger(i?.hobby) && HOBBIES[i.hobby!]) { hobbies.add(i.hobby!); continue; }
    const name = line(i?.name, 'interests', 30), known = HOBBIES.find(h => h.name.toLowerCase() === name.toLowerCase());
    if (known) hobbies.add(known.hobby!); else if (name) tags.set(name.toLowerCase(), name);
  }
  return { hobbies: [...hobbies].sort((a, b) => a - b), tags: [...tags.values()].slice(0, 20) };
}
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

// ---- the community ----

interface Call { me: Person; body: Body; id: string; second: string; query: URLSearchParams; token: string; from: string }
type Handler = (c: Call) => unknown;
type Rule = 'open' | 'admin';

export class Community {
  private store: Store;
  private o: Required<Options>;
  private last = 0;
  private busy = new Map<string, number[]>();
  private routes: [string, RegExp, Handler, Rule?][] = [];

  constructor(store: Store, options: Options = {}) {
    this.store = store;
    this.o = { send: () => {}, online: () => new Set(), now: Date.now, later: (ms, fn) => { setTimeout(fn, ms); }, admins: [], signUpsPerHour: 10, pictures: true, ...options };
    this.addRoutes();
    if (!store.get('site', 'settings')) {
      store.put('site', { id: 'settings', maintenance: false, registration: true, pictures: this.o.pictures } as Doc);
      seed(store, this.o.now());
    }
    // the setting decides, so somebody can sign up first and be named afterwards
    const { admins } = this.o;
    if (admins !== 'first') for (const p of store.all<Person>('people')) if (!p.sample && p.admin !== admins.includes(p.username)) store.put('people', { ...p, admin: !p.admin } as Person);
  }

  /** Answers one request of the HTTP API. */
  async handle(r: Request): Promise<{ status: number; body: unknown }> {
    try {
      const url = new URL(r.path, 'http://x'), path = url.pathname.replace(/^\/api\/v1/, '');
      for (const [method, pattern, fn, rule] of this.routes) {
        const m = method === r.method && pattern.exec(path);
        if (!m) continue;
        const body = (r.body && typeof r.body === 'object' && !Array.isArray(r.body) ? r.body : {}) as Body;
        const c = { body, id: '', second: '', query: url.searchParams, token: '', from: r.from ?? '' } as Call;
        try { [c.id, c.second] = [decodeURIComponent(m[1] ?? ''), decodeURIComponent(m[2] ?? '')]; } catch { throw new Problem('That address could not be read.'); }
        if (rule !== 'open') {
          c.token = await sha(String(r.token ?? ''));
          c.me = this.whoIs(c.token);
          if (rule === 'admin' && !c.me.admin) throw new Problem('Only people who run the site can do this.', '', 403);
          if (method !== 'GET') {
            if (this.settings().maintenance && !c.me.admin && !path.startsWith('/auth/')) throw new Problem('The site is being looked after, so nothing can be changed right now.', '', 503);
            this.slowDown(c.me.id);
          }
        }
        return { status: 200, body: (await fn(c)) ?? { ok: true } };
      }
      throw new Problem('Not found.', '', 404);
    } catch (e) {
      if (e instanceof Problem) return { status: e.status, body: { field: e.field, message: e.message } };
      throw e;
    }
  }

  /** The person a session token belongs to, or null. */
  async session(token: string) { try { return this.whoIs(await sha(token)).id; } catch { return null; } }

  /** Who should hear when this person comes and goes: their connections, if they share their activity. */
  circleOf(id: string) { return this.store.get<Person>('people', id)?.settings.showActivity ? this.friends(id).map(l => (l.from === id ? l.to : l.from)) : []; }

  private whoIs(token: string): Person {
    const s = this.store.get<Doc & { person: string; until: number }>('sessions', token), p = s && s.until > this.o.now() && this.store.get<Person>('people', s.person);
    if (!p) throw new Problem('Sign in to continue.', '', 401);
    if (p.suspended) throw new Problem('This account is suspended.', '', 403);
    return p;
  }

  // ---- small helpers ----

  private settings() { return this.store.get<Doc & PlatformSettings>('site', 'settings')!; }
  private people() { return this.store.all<Person>('people').filter(p => !p.suspended); }
  private person(id: string) { const p = this.store.get<Person>('people', id); if (!p || p.suspended) throw missing('account'); return p; }
  /** The current time, never the same twice, so things keep the order they happened in. */
  private stamp() { this.last = Math.max(this.o.now(), this.last + 1); return this.last; }
  private newId() { return crypto.randomUUID(); }
  private save(p: Person) { this.store.put('people', p); }
  /** Looks up somebody the viewer is allowed to see and write to. */
  private other(me: Person, id: string) { const p = this.person(id); if (p.id === me.id || this.apart(me.id, id)) throw missing('account'); return p; }

  private slowDown(id: string) {
    const now = this.o.now(), recent = (this.busy.get(id) ?? []).filter(t => t > now - 10e3);
    if (recent.length >= 60) throw new Problem('That was too fast. Wait a few seconds.', '', 429);
    this.busy.set(id, [...recent, now]);
  }
  private limit(what: string, most: number, span: number, message: string) {
    const now = this.o.now(), at = (this.store.get<Doc & { at: number[] }>('tries', what)?.at ?? []).filter(t => t > now - span);
    if (at.length >= most) throw new Problem(message, '', 429);
    this.store.put('tries', { id: what, at: [...at, now] } as Doc);
  }

  private link(a: string, b: string) { return this.store.get<LinkDoc>('links', [a, b].sort().join('|')); }
  private setLink(from: string, to: string, state: LinkDoc['state']) { this.store.put('links', { id: [from, to].sort().join('|'), from, to, state, at: this.o.now() } as LinkDoc); }
  private apart(a: string, b: string) { return this.link(a, b)?.state === 'blocked'; }
  private friends(id: string) { return this.store.all<LinkDoc>('links').filter(l => l.state === 'friends' && (l.from === id || l.to === id)); }

  private picture(v: unknown, old = '') {
    if (v === old) return old;
    if (!v) { if (old) this.store.dropPicture(old); return ''; }
    if (!this.settings().pictures) throw new Problem('Adding pictures is switched off on this site.', 'image', 403);
    if (typeof v !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v)) throw new Problem('Use a JPG, PNG or WebP picture.', 'image');
    if (v.length > 400_000) throw new Problem('This picture is too large.', 'image');
    if (old) this.store.dropPicture(old);
    return this.store.keepPicture(v);
  }

  /** Counts something the person did. Points stop at a daily limit, so there is no reason to click for their sake. */
  private did(me: Person, points: number) {
    const d = day(this.o.now()), before = me.days[d] ?? 0, today = me.pointDay?.day === d ? me.pointDay.points : 0;
    const add = Math.max(0, Math.min(points, DAILY_POINTS - today));
    me.days = Object.fromEntries([...Object.entries(me.days).filter(([k]) => k !== d && k > day(this.o.now() - 14 * DAY)), [d, before + 1]]);
    me.pointDay = { day: d, points: today + add };
    me.points += add;
    this.save(me);
  }

  private note(to: string, type: NoteType, text: string, from?: Person, link?: string) {
    const p = this.store.get<Person>('people', to);
    if (!p || p.sample || from?.id === to || p.settings.muted.includes(type)) return;
    const n: NoteDoc = { id: this.newId(), to, type, from: from?.id, text, at: this.stamp(), read: false, link };
    this.store.put('notes', n);
    this.o.send(to, { type: 'note', note: this.showNote(n) });
  }

  // ---- what people see ----

  private author(id: string): Author {
    const p = this.store.get<Person>('people', id);
    return p ? { id, name: p.name, avatar: p.avatar, isVerified: p.verified, isSample: p.sample } : { id: '', name: 'Deleted account', avatar: '', isVerified: false, isSample: false };
  }
  private interestsOf(p: Person): Interest[] { return [...p.hobbies.map(h => HOBBIES[h]), ...p.tags.map(name => ({ id: `t-${name.toLowerCase()}`, name }))]; }

  private badges(p: Person): Badge[] {
    const posts = this.store.all<PostDoc>('posts');
    const n = { friends: this.friends(p.id).length, hobbies: p.hobbies.length, posts: posts.filter(x => x.author === p.id).length,
      hosted: this.store.all<EventDoc>('events').filter(e => e.host === p.id).length, comments: posts.reduce((s, x) => s + x.comments.filter(c => c.author === p.id).length, 0) };
    return BADGES.filter(b => b.earned(n)).map(({ earned: _, ...b }) => b);
  }
  private user(p: Person, viewer: Person, online = this.o.online()): User {
    const l = p.id === viewer.id ? undefined : this.link(p.id, viewer.id), tags = new Set(viewer.tags.map(t => t.toLowerCase()));
    return {
      id: p.id, username: p.username, name: p.name, avatar: p.avatar, bio: p.bio, location: p.location, interests: this.interestsOf(p),
      isOnline: p.settings.showActivity && online.has(p.id), isVerified: p.verified, isSample: p.sample, points: p.points, level: 1 + Math.floor(p.points / LEVEL), badges: this.badges(p), joined: p.joined,
      link: !l || l.state === 'blocked' ? 'none' : l.state === 'friends' ? 'friends' : l.from === viewer.id ? 'asked' : 'asks',
      matchScore: p.id === viewer.id ? undefined : matchPercent(viewer.hobbies, p.hobbies),
      shared: p.id === viewer.id ? [] : [...p.hobbies.filter(h => viewer.hobbies.includes(h)).map(h => HOBBIES[h].name), ...p.tags.filter(t => tags.has(t.toLowerCase()))],
    };
  }
  private myself(p: Person): Me {
    return { ...this.user(p, p), isOnline: true, coins: p.coins, coinsToday: p.coinDay !== day(this.o.now()), language: p.language, circles: p.circles, savedPostIds: p.saved, settings: p.settings,
      isAdmin: p.admin, verificationStatus: p.verified ? 'verified' : p.asked ? 'pending' : 'none', isNew: p.isNew };
  }
  private showPost(p: PostDoc, me: Person): Post {
    return {
      id: p.id, author: this.author(p.author), content: p.text, image: p.image, circle: p.circle, at: p.at, likes: p.likes.length, liked: p.likes.includes(me.id), isBoosted: p.boostedUntil > this.o.now(),
      comments: p.comments.filter(c => !this.apart(c.author, me.id)).map(c => ({ id: c.id, author: this.author(c.author), text: c.text, at: c.at })),
      poll: p.poll && { id: p.id, question: p.poll.question, options: p.poll.options.map((x, i) => ({ id: String(i), text: x.text, votes: x.votes.length })),
        totalVotes: p.poll.options.reduce((s, x) => s + x.votes.length, 0), myVote: ((i: number) => (i < 0 ? null : String(i)))(p.poll.options.findIndex(x => x.votes.includes(me.id))) },
    };
  }
  /** Posts this person may see, newest first. */
  private posts(me: Person, fits: (p: PostDoc) => boolean = () => true) {
    return this.store.all<PostDoc>('posts').filter(p => fits(p) && !me.hidden.includes(p.id) && !this.apart(p.author, me.id) && !this.store.get<Person>('people', p.author)?.suspended).sort((a, b) => b.at - a.at);
  }
  private post(me: Person, id: string) { const p = this.store.get<PostDoc>('posts', id); if (!p || this.apart(p.author, me.id)) throw missing('post'); return p; }
  private event(e: EventDoc, me: Person): Event {
    let start = e.start;
    while (e.weekly && start < this.o.now() - 3 * HOUR) start += 7 * DAY;
    return { id: e.id, title: e.title, start, location: e.location, image: e.image, category: e.category, description: e.text, host: this.author(e.host), attendees: e.going.length, joined: e.going.includes(me.id), weekly: e.weekly };
  }
  private events(me: Person) { return this.store.all<EventDoc>('events').filter(e => !this.apart(e.host, me.id)).map(e => this.event(e, me)).filter(e => e.start > this.o.now() - 3 * HOUR).sort((a, b) => a.start - b.start); }
  private showNote(n: NoteDoc): Note { return { id: n.id, type: n.type, from: n.from ? this.author(n.from) : undefined, text: n.text, at: n.at, read: n.read, link: n.link }; }
  private showMessage({ hiddenFor: _, ...m }: MessageDoc): Message { return m; }
  private recommended(me: Person) {
    const online = this.o.online();
    return this.people().filter(p => p.id !== me.id && p.settings.inDiscover && !p.isNew && !me.passed.includes(p.id) && !this.link(p.id, me.id)).map(p => ({ p, m: matchPercent(me.hobbies, p.hobbies) ?? 0 }))
      .sort((a, b) => b.m - a.m || a.p.name.localeCompare(b.p.name)).slice(0, 60).map(x => this.user(x.p, me, online));
  }
  private report(r: ReportDoc): Report { return { id: r.id, kind: r.kind, about: r.about, author: r.author ? this.author(r.author) : undefined, reason: r.reason, more: r.more, by: this.author(r.by), at: r.at, status: r.status }; }

  // ---- the API ----

  private addRoutes() {
    const on = (method: string, path: string, fn: Handler, rule?: Rule) => { this.routes.push([method, new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`), fn, rule]); };
    const s = this.store, now = () => this.o.now();

    on('GET', '/status', (): Status => { const { maintenance, registration, pictures } = this.settings(), all = this.people(), samples = all.filter(p => p.sample).length; return { settings: { maintenance, registration, pictures }, people: all.length - samples, samples }; }, 'open');

    // accounts
    on('POST', '/auth/register', async c => {
      if (!this.settings().registration) throw new Problem('New accounts are switched off at the moment.', '', 403);
      const name = line(c.body.name, 'name', 40, 'Enter your name.'), user = username(c.body.username), k = key(c.body.key);
      const taken = () => { if (s.all<Person>('people').some(p => p.username === user)) throw new Problem('That username is taken.', 'username'); };
      taken();
      const salt = random(), code = recoveryCode(), hash = await sha(salt + k), recovery = await sha(salt + cleanCode(code));
      taken(); // again, because someone else may have used it in the meantime
      this.limit(`up ${c.from}`, this.o.signUpsPerHour, HOUR, 'Too many new accounts from this connection. Try again in an hour.');
      const real = s.all<Person>('people').filter(p => !p.sample);
      const p = blank(this.newId(), user, name, now());
      Object.assign(p, { salt, hash, recovery, admin: this.o.admins === 'first' ? !real.length : this.o.admins.includes(user) });
      this.save(p);
      this.note(p.id, 'system', 'Welcome! Pick your hobbies to see who you match with.', undefined, 'discover');
      return { ...(await this.begin(p)), recoveryCode: code };
    }, 'open');
    on('POST', '/auth/login', async c => {
      const user = String(c.body.username ?? '').trim().toLowerCase().slice(0, 20), wait = 'Too many attempts. Try again in a few minutes.';
      this.limit(`in ${c.from}`, 30, HOUR / 4, wait); this.limit(`in as ${user}`, 10, HOUR / 4, wait);
      const p = s.all<Person>('people').find(x => x.username === user && !x.sample);
      if ((await sha((p?.salt ?? '') + key(c.body.key))) !== p?.hash) throw new Problem('That username and password do not match an account.', 'password');
      if (p.suspended) throw new Problem('This account is suspended.', '', 403);
      s.drop('tries', `in as ${user}`);
      return this.begin(p);
    }, 'open');
    on('POST', '/auth/reset-password', async c => {
      const user = String(c.body.username ?? '').trim().toLowerCase().slice(0, 20);
      this.limit(`reset ${c.from}`, 10, HOUR, 'Too many attempts. Try again in an hour.');
      const p = s.all<Person>('people').find(x => x.username === user && !x.sample);
      if (!p || (await sha(p.salt + cleanCode(c.body.code))) !== p.recovery) throw new Problem('That username and recovery code do not match an account.', 'code');
      return this.newPassword(p, key(c.body.key));
    }, 'open');
    on('GET', '/auth/me', c => { if (now() - c.me.active > HOUR) { c.me.active = now(); this.save(c.me); } return this.myself(c.me); });
    on('POST', '/auth/logout', c => { s.drop('sessions', c.token); });
    on('POST', '/auth/change-password', async c => {
      if ((await sha(c.me.salt + key(c.body.current))) !== c.me.hash) throw new Problem('That is not your current password.', 'current');
      return this.newPassword(c.me, key(c.body.key));
    });
    on('POST', '/auth/recovery-code', async c => { const code = recoveryCode(); c.me.recovery = await sha(c.me.salt + cleanCode(code)); this.save(c.me); return { recoveryCode: code }; });
    on('DELETE', '/auth/account', c => { this.forget(c.me); });

    // people
    on('GET', '/users/recommended', c => this.recommended(c.me));
    on('GET', '/users/daily', c => { const best = this.recommended(c.me).slice(0, 7); return { user: best.length ? best[Math.floor(now() / DAY) % best.length] : null }; });
    on('GET', '/users/friends', c => { const online = this.o.online(); return this.friends(c.me.id).map(l => this.store.get<Person>('people', l.from === c.me.id ? l.to : l.from)).filter(p => p && !p.suspended).map(p => this.user(p!, c.me, online)); });
    on('GET', '/users/requests', c => s.all<LinkDoc>('links').filter(l => l.state === 'asked' && l.to === c.me.id).map(l => this.user(this.person(l.from), c.me)));
    on('GET', '/users/blocked', c => s.all<LinkDoc>('links').filter(l => l.state === 'blocked' && l.from === c.me.id).map(l => this.author(l.to)));
    on('DELETE', '/users/blocked/:id', c => { const l = this.link(c.me.id, c.id); if (l?.state === 'blocked' && l.from === c.me.id) s.drop('links', l.id); });
    on('GET', '/users/me/suggestions', (c): Suggestion[] => suggest(c.me.hobbies));
    on('POST', '/users/me/passed/reset', c => { c.me.passed = []; this.save(c.me); });
    on('POST', '/users/verify', c => {
      if (c.me.verified) throw new Problem('You already have the badge.');
      c.me.asked = { note: words(c.body.note, 'note', 300, 'Write a line about yourself.'), at: now() }; this.save(c.me);
      for (const a of this.people()) if (a.admin) this.note(a.id, 'system', `${c.me.name} asked for the verified badge.`, undefined, 'admin');
    });
    on('PATCH', '/users/me', c => { this.update(c.me, c.body); return this.myself(c.me); });
    on('GET', '/users/:id', c => this.user(c.id === c.me.id ? c.me : this.other(c.me, c.id), c.me));
    on('GET', '/users/:id/posts', c => this.posts(c.me, p => p.author === c.id).slice(0, 50).map(p => this.showPost(p, c.me)));
    on('GET', '/users/:id/media', c => this.posts(c.me, p => p.author === c.id && !!p.image).map(p => ({ post: p.id, image: p.image })));
    on('GET', '/users/:id/stats', (c): Stats => {
      const p = c.id === c.me.id ? c.me : this.other(c.me, c.id), kinds = new Map<Category, number>();
      for (const h of p.hobbies) kinds.set(HOBBIES[h].category!, (kinds.get(HOBBIES[h].category!) ?? 0) + 1);
      const week = now() - 7 * DAY;
      return { interests: [...kinds].map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value), days: Array.from({ length: 7 }, (_, i) => day(now() - (6 - i) * DAY)).map(d => ({ day: d, actions: p.days[d] ?? 0 })),
        newFriends: this.friends(p.id).filter(l => l.at > week).length, eventsJoined: s.all<EventDoc>('events').filter(e => e.going.includes(p.id)).length, posts: s.all<PostDoc>('posts').filter(x => x.author === p.id && x.at > week).length };
    });
    on('POST', '/users/:id/connect', c => {
      const p = this.other(c.me, c.id), l = this.link(c.me.id, p.id);
      if (l?.state === 'friends' || (l?.state === 'asked' && l.from === c.me.id)) return { link: l.state };
      this.limit(`connect ${c.me.id}`, 60, DAY, 'That is a lot of requests for one day. Try again tomorrow.');
      const friends = !!l || p.sample; // sample people say yes to everyone
      this.setLink(c.me.id, p.id, friends ? 'friends' : 'asked');
      this.did(c.me, 5);
      this.note(p.id, 'connect', l ? 'accepted your request. Say hello!' : 'would like to connect with you.', c.me, l ? `messages/${c.me.id}` : `user/${c.me.id}`);
      this.o.send(p.id, { type: 'changed', what: 'people' });
      return { link: friends ? 'friends' : 'asked' };
    });
    on('DELETE', '/users/:id/connect', c => { const l = this.link(c.me.id, c.id); if (l && l.state !== 'blocked') { s.drop('links', l.id); this.o.send(c.id, { type: 'changed', what: 'people' }); } });
    on('POST', '/users/:id/pass', c => { this.other(c.me, c.id); if (!c.me.passed.includes(c.id)) c.me.passed = [...c.me.passed, c.id].slice(-500); this.save(c.me); });
    on('POST', '/users/:id/block', c => {
      const p = this.other(c.me, c.id);
      this.setLink(c.me.id, p.id, 'blocked');
      for (const what of ['people', 'chats', 'feed'] as const) this.o.send(p.id, { type: 'changed', what });
    });
    on('POST', '/users/:id/gift', c => {
      const p = this.other(c.me, c.id), amount = Number(c.body.amount);
      if (![10, 50, 100].includes(amount)) throw new Problem('Choose 10, 50 or 100 coins.');
      this.spend(c.me, amount);
      p.coins += amount; this.save(p); this.did(c.me, 5);
      this.note(p.id, 'gift', `sent you ${amount} coins.`, c.me, `user/${c.me.id}`);
      return this.myself(c.me);
    });
    on('POST', '/coins/daily', c => {
      if (c.me.coinDay === day(now())) throw new Problem('You already collected today\'s coins. Come back tomorrow.');
      c.me.coinDay = day(now()); c.me.coins += DAILY_COINS; this.save(c.me);
      return this.myself(c.me);
    });

    // posts and stories
    on('GET', '/posts/feed', c => {
      const page = Math.max(1, Math.floor(Number(c.query.get('page')) || 1)), popular = c.query.get('sort') === 'popular', saved = c.query.get('only') === 'saved';
      const all = this.posts(c.me, p => !saved || c.me.saved.includes(p.id));
      if (popular) all.sort((a, b) => b.likes.length + b.comments.length - a.likes.length - a.comments.length);
      const boosted = (p: PostDoc) => +(p.boostedUntil > now());
      return { posts: all.sort((a, b) => boosted(b) - boosted(a)).slice((page - 1) * PAGE, page * PAGE).map(p => this.showPost(p, c.me)), more: all.length > page * PAGE };
    });
    on('POST', '/posts', c => {
      const text = words(c.body.content, 'content', 1000), circle = oneOf(c.body.circle, Object.keys(CIRCLES), 'circle'), poll = c.body.poll as { question?: unknown; options?: unknown } | undefined;
      let made: PostDoc['poll'];
      if (poll) {
        const options = list(poll.options).map(o => line(o, 'poll', 60)).filter(Boolean);
        if (options.length < 2 || options.length > 6 || new Set(options).size < options.length) throw new Problem('A poll needs 2 to 6 different answers.', 'poll');
        made = { question: line(poll.question, 'poll', 120, 'Write a question for the poll.'), options: options.map(text => ({ text, votes: [] })) };
      }
      if (!text && !c.body.image && !made) throw new Problem('Write something first.', 'content');
      this.limit(`posts ${c.me.id}`, 30, DAY, 'You have posted 30 times today. Try again tomorrow.');
      const p: PostDoc = { id: this.newId(), author: c.me.id, text, circle, at: this.stamp(), likes: [], comments: [], poll: made, boostedUntil: 0 };
      if (c.body.image) p.image = this.picture(c.body.image);
      s.put('posts', p); this.did(c.me, 20);
      this.o.send(null, { type: 'changed', what: 'feed' }, c.me.id);
      return this.showPost(p, c.me);
    });
    on('GET', '/posts/:id', c => this.showPost(this.post(c.me, c.id), c.me));
    on('DELETE', '/posts/:id', c => { const p = this.post(c.me, c.id); if (p.author !== c.me.id) throw new Problem('You can only delete your own posts.', '', 403); this.dropPost(p); });
    // somebody answered: only the author's pages are told, so a busy post does not wake everybody
    const touched = (p: PostDoc, me: Person) => { if (p.author !== me.id) this.o.send(p.author, { type: 'changed', what: 'feed' }); return this.showPost(p, me); };
    on('POST', '/posts/:id/like', c => {
      const p = this.post(c.me, c.id), liked = !p.likes.includes(c.me.id);
      p.likes = liked ? [...p.likes, c.me.id] : p.likes.filter(x => x !== c.me.id); s.put('posts', p);
      if (liked && this.once(c.me, `like ${p.id}`)) { this.did(c.me, 2); this.note(p.author, 'like', `liked your post “${short(p.text || p.poll?.question || 'a picture')}”`, c.me, `post/${p.id}`); }
      return touched(p, c.me);
    });
    on('POST', '/posts/:id/comments', c => {
      const p = this.post(c.me, c.id), text = words(c.body.text, 'text', 300, 'Write something first.');
      if (p.comments.length >= 200) throw new Problem('This post has reached 200 comments.');
      p.comments = [...p.comments, { id: this.newId(), author: c.me.id, text, at: this.stamp() }]; s.put('posts', p); this.did(c.me, 5);
      this.note(p.author, 'comment', `commented: “${short(text)}”`, c.me, `post/${p.id}`);
      return touched(p, c.me);
    });
    on('DELETE', '/posts/:id/comments/:comment', c => {
      const p = this.post(c.me, c.id), x = p.comments.find(y => y.id === c.second);
      if (x && x.author !== c.me.id && p.author !== c.me.id) throw new Problem('You can only delete your own comments.', '', 403);
      p.comments = p.comments.filter(y => y !== x); s.put('posts', p);
      return touched(p, c.me);
    });
    on('POST', '/posts/:id/save', c => { this.post(c.me, c.id); c.me.saved = c.me.saved.includes(c.id) ? c.me.saved.filter(x => x !== c.id) : [...c.me.saved, c.id].slice(-300); this.save(c.me); return this.myself(c.me); });
    on('POST', '/posts/:id/hide', c => { this.post(c.me, c.id); c.me.hidden = [...c.me.hidden, c.id].slice(-300); this.save(c.me); });
    on('POST', '/posts/:id/boost', c => {
      const p = this.post(c.me, c.id);
      if (p.author !== c.me.id) throw new Problem('You can only boost your own posts.', '', 403);
      if (p.boostedUntil > now()) throw new Problem('This post is already boosted.');
      this.spend(c.me, BOOST); this.save(c.me);
      p.boostedUntil = now() + DAY; s.put('posts', p);
      return this.myself(c.me);
    });
    on('POST', '/polls/:id/vote', c => {
      const p = this.post(c.me, c.id), o = p.poll?.options[Number(c.body.optionId)];
      if (!o) throw missing('answer');
      if (p.poll!.options.some(x => x.votes.includes(c.me.id))) throw new Problem('You already voted.');
      o.votes = [...o.votes, c.me.id]; s.put('posts', p); this.did(c.me, 2);
      return touched(p, c.me);
    });
    on('GET', '/stories', (c): Story[] => s.all<StoryDoc>('stories').filter(x => (x.at > now() - DAY || this.store.get<Person>('people', x.author)?.sample) && !this.apart(x.author, c.me.id)).sort((a, b) => b.at - a.at)
      .map(x => ({ id: x.id, author: this.author(x.author), image: x.image, at: x.at, isSeen: x.seen.includes(c.me.id) })));
    on('POST', '/stories', c => {
      if (!c.body.image) throw new Problem('Choose a picture first.', 'image');
      this.limit(`stories ${c.me.id}`, 10, DAY, 'You have added 10 stories today. Try again tomorrow.');
      s.put('stories', { id: this.newId(), author: c.me.id, image: this.picture(c.body.image), at: now(), seen: [] } as StoryDoc); this.did(c.me, 10);
      this.o.send(null, { type: 'changed', what: 'feed' }, c.me.id);
    });
    on('POST', '/stories/:id/seen', c => { const x = s.get<StoryDoc>('stories', c.id); if (x && !x.seen.includes(c.me.id)) { x.seen = [...x.seen, c.me.id]; s.put('stories', x); } });
    on('DELETE', '/stories/:id', c => { const x = s.get<StoryDoc>('stories', c.id); if (x?.author === c.me.id) { s.drop('stories', x.id); s.dropPicture(x.image); } });

    // circles
    const circle = (name: string, me: Person): Circle => {
      if (!Object.hasOwn(CIRCLES, name)) throw missing('circle');
      const members = this.people().filter(p => p.circles.includes(name)), online = this.o.online(), topics = new Map<string, number>();
      for (const p of this.posts(me, x => x.circle === name)) for (const tag of new Set(p.text.toLowerCase().match(/#[\p{L}\p{N}_]{2,30}/gu) ?? [])) topics.set(tag, (topics.get(tag) ?? 0) + 1);
      return { name, about: CIRCLES[name], members: members.length, online: members.filter(p => p.settings.showActivity && online.has(p.id)).length, joined: me.circles.includes(name), topics: [...topics].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([tag, posts]) => ({ tag, posts })) };
    };
    on('GET', '/circles', c => Object.keys(CIRCLES).map(n => circle(n, c.me)));
    on('GET', '/circles/:name', c => circle(c.id, c.me));
    on('GET', '/circles/:name/members', c => { circle(c.id, c.me); const online = this.o.online(); return this.people().filter(p => p.circles.includes(c.id) && !this.apart(p.id, c.me.id)).sort((a, b) => b.points - a.points).slice(0, 60).map(p => this.user(p, c.me, online)); });
    on('GET', '/circles/:name/posts', c => { circle(c.id, c.me); return this.posts(c.me, p => p.circle === c.id).slice(0, 50).map(p => this.showPost(p, c.me)); });
    on('POST', '/circles/:name/join', c => { circle(c.id, c.me); c.me.circles = c.me.circles.includes(c.id) ? c.me.circles.filter(x => x !== c.id) : [...c.me.circles, c.id]; this.save(c.me); return circle(c.id, c.me); });

    // events
    on('GET', '/events', c => this.events(c.me));
    on('POST', '/events', c => {
      const start = Number(c.body.start);
      const e: EventDoc = { id: this.newId(), title: line(c.body.title, 'title', 80, 'Give the event a title.'), start, location: line(c.body.location, 'location', 80, 'Say where it is, or write “Online”.'),
        category: oneOf(c.body.category, CATEGORIES, 'category'), text: words(c.body.description, 'description', 600), image: '', host: c.me.id, going: [c.me.id], weekly: false };
      if (!Number.isFinite(start) || start < now() || start > now() + 366 * DAY) throw new Problem('Choose a time within the next year.', 'start');
      this.limit(`events ${c.me.id}`, 5, DAY, 'You have added 5 events today. Try again tomorrow.');
      e.image = this.picture(c.body.image);
      s.put('events', e); this.did(c.me, 20);
      this.o.send(null, { type: 'changed', what: 'events' }, c.me.id);
      return this.event(e, c.me);
    });
    const event = (c: Call) => { const e = s.get<EventDoc>('events', c.id); if (!e || this.apart(e.host, c.me.id)) throw missing('event'); return e; };
    on('POST', '/events/:id/join', c => {
      const e = event(c), going = !e.going.includes(c.me.id);
      e.going = going ? [...e.going, c.me.id] : e.going.filter(x => x !== c.me.id); s.put('events', e);
      if (going && this.once(c.me, `event ${e.id}`)) { this.did(c.me, 10); this.note(e.host, 'event', `is coming to “${short(e.title)}”.`, c.me, 'events'); }
      return this.event(e, c.me);
    });
    on('DELETE', '/events/:id', c => {
      const e = event(c);
      if (e.host !== c.me.id && !c.me.admin) throw new Problem('Only the host can cancel an event.', '', 403);
      for (const id of e.going) this.note(id, 'event', `“${short(e.title)}” was cancelled.`, undefined, 'events');
      s.drop('events', e.id); if (e.image) s.dropPicture(e.image);
      this.o.send(null, { type: 'changed', what: 'events' }, c.me.id);
    });

    // messages
    const between = (a: string, b: string) => s.all<MessageDoc>('messages').filter(m => ((m.from === a && m.to === b) || (m.from === b && m.to === a)) && !m.hiddenFor.includes(a)).sort((x, y) => x.at - y.at);
    on('GET', '/chats', (c): Chat[] => {
      const online = this.o.online(), chats = new Map<string, MessageDoc[]>();
      for (const m of s.all<MessageDoc>('messages')) if ((m.from === c.me.id || m.to === c.me.id) && !m.hiddenFor.includes(c.me.id)) { const o = m.from === c.me.id ? m.to : m.from; chats.set(o, [...(chats.get(o) ?? []), m]); }
      return [...chats].filter(([id]) => !this.apart(id, c.me.id) && s.get('people', id)).map(([id, ms]) => ({ user: this.user(s.get<Person>('people', id)!, c.me, online), unread: ms.filter(m => m.to === c.me.id && !m.seen).length, messages: ms.sort((a, b) => a.at - b.at).slice(-200).map(this.showMessage) }))
        .sort((a, b) => b.messages.at(-1)!.at - a.messages.at(-1)!.at);
    });
    on('POST', '/chats/:id/messages', c => {
      const p = this.other(c.me, c.id), m: MessageDoc = { id: this.newId(), from: c.me.id, to: p.id, text: words(c.body.text, 'text', 500, 'Write something first.'), at: this.stamp(), seen: p.sample, hiddenFor: [] };
      this.limit(`chat ${c.me.id}`, 300, DAY, 'You have sent 300 messages today. Try again tomorrow.');
      s.put('messages', m);
      for (const id of [p.id, c.me.id]) this.o.send(id, { type: 'message', message: this.showMessage(m) });
      if (p.sample) this.answer(p, c.me.id, between(c.me.id, p.id).filter(x => x.from === p.id).length);
      return this.showMessage(m);
    });
    on('POST', '/chats/:id/seen', c => {
      const unread = between(c.me.id, c.id).filter(m => m.to === c.me.id && !m.seen);
      for (const m of unread) { m.seen = true; s.put('messages', m); }
      if (unread.length) { this.o.send(c.id, { type: 'seen', by: c.me.id }); this.o.send(c.me.id, { type: 'changed', what: 'chats' }); }
    });
    on('POST', '/chats/:id/typing', c => { if (!this.other(c.me, c.id).sample) this.o.send(c.id, { type: 'typing', from: c.me.id }); });
    on('DELETE', '/chats/:id', c => { for (const m of between(c.me.id, c.id)) { m.hiddenFor = [...m.hiddenFor, c.me.id]; if (m.hiddenFor.length > 1 || !s.get('people', c.id) || this.store.get<Person>('people', c.id)?.sample) s.drop('messages', m.id); else s.put('messages', m); } });

    // notifications, search and reports
    on('GET', '/notifications', c => s.all<NoteDoc>('notes').filter(n => n.to === c.me.id).sort((a, b) => b.at - a.at).slice(0, 100).map(n => this.showNote(n)));
    on('PUT', '/notifications/read-all', c => { for (const n of s.all<NoteDoc>('notes')) if (n.to === c.me.id && !n.read) { n.read = true; s.put('notes', n); } });
    on('GET', '/search', (c): SearchResults => {
      const q = (c.query.get('q') ?? '').trim().toLowerCase().slice(0, 60);
      if (!q) return { users: [], events: [], circles: [] };
      const online = this.o.online(), has = (...t: string[]) => t.some(x => x.toLowerCase().includes(q));
      return { users: this.people().filter(p => p.id !== c.me.id && !p.isNew && !this.apart(p.id, c.me.id) && has(p.name, p.username, ...this.interestsOf(p).map(i => i.name))).slice(0, 8).map(p => this.user(p, c.me, online)),
        events: this.events(c.me).filter(e => has(e.title, e.location, e.category)).slice(0, 5), circles: Object.keys(CIRCLES).filter(n => has(n, CIRCLES[n])) };
    });
    on('POST', '/reports', c => {
      const kind = oneOf(c.body.kind, ['post', 'user'], 'kind') as ReportDoc['kind'], target = String(c.body.target ?? '');
      const post = kind === 'post' ? this.post(c.me, target) : undefined, author = post?.author ?? this.other(c.me, target).id;
      this.limit(`report ${c.me.id}`, 20, DAY, 'You have sent 20 reports today. Try again tomorrow.');
      s.put('reports', { id: this.newId(), kind, target, author, about: short(post ? post.text || post.poll?.question || 'A picture' : this.author(target).name, 120), reason: oneOf(c.body.reason, REASONS, 'reason'), more: words(c.body.more, 'more', 500), by: c.me.id, at: now(), status: 'pending' } as ReportDoc);
      for (const a of this.people()) if (a.admin) this.note(a.id, 'system', 'There is a new report to look at.', undefined, 'admin');
    });

    // running the site
    on('GET', '/admin/overview', (c): Overview => {
      const online = this.o.online(), { maintenance, registration, pictures } = this.settings(), all = s.all<Person>('people');
      return { users: all.sort((a, b) => +a.sample - +b.sample || b.joined - a.joined).map((p): AdminUser => ({ ...this.user(p, c.me, online), isAdmin: p.admin, suspended: p.suspended, warnings: p.warnings })),
        reports: s.all<ReportDoc>('reports').sort((a, b) => b.at - a.at).map(r => this.report(r)), verifications: all.filter(p => p.asked && !p.verified).map(p => ({ user: this.author(p.id), ...p.asked! })),
        settings: { maintenance, registration, pictures }, activeToday: all.filter(p => !p.sample && p.active > now() - DAY).length };
    }, 'admin');
    on('PATCH', '/admin/settings', c => { const x = this.settings(); for (const k of ['maintenance', 'registration', 'pictures'] as const) if (typeof c.body[k] === 'boolean') x[k] = c.body[k] as boolean; s.put('site', x); return { maintenance: x.maintenance, registration: x.registration, pictures: x.pictures }; }, 'admin');
    on('POST', '/admin/users/:id/:action', c => {
      const p = s.get<Person>('people', c.id);
      if (!p) throw missing('account');
      if (p.admin) throw new Problem('This person runs the site.', '', 403);
      if (c.second === 'warn') { p.warnings++; this.save(p); this.note(p.id, 'system', 'The people who run this site ask you to keep to the community rules.', undefined, 'terms'); }
      else if (c.second === 'suspend') { p.suspended = !p.suspended; this.save(p); if (p.suspended) this.signOutEverywhere(p.id); }
      else if (c.second === 'delete') this.forget(p);
      else throw new Problem('Not found.', '', 404);
    }, 'admin');
    on('POST', '/admin/verifications/:id', c => {
      const p = s.get<Person>('people', c.id);
      if (!p?.asked) throw missing('request');
      p.verified = c.body.approve === true; p.asked = undefined; this.save(p);
      this.note(p.id, 'system', p.verified ? 'You now have the verified badge.' : 'Your request for the verified badge was turned down.', undefined, 'settings');
      this.o.send(p.id, { type: 'changed', what: 'me' });
    }, 'admin');
    on('PUT', '/admin/reports/:id/:action', c => {
      const r = s.get<ReportDoc>('reports', c.id);
      if (!r) throw missing('report');
      if (c.second === 'remove') { const p = s.get<PostDoc>('posts', r.target); if (p) this.dropPost(p); }
      else if (c.second !== 'resolve' && c.second !== 'dismiss') throw new Problem('Not found.', '', 404);
      r.status = c.second === 'dismiss' ? 'dismissed' : 'resolved'; s.put('reports', r);
      return this.report(r);
    }, 'admin');
  }

  // ---- longer jobs ----

  private async begin(p: Person) {
    const token = random();
    this.store.put('sessions', { id: await sha(token), person: p.id, until: this.o.now() + 30 * DAY } as Doc);
    p.active = this.o.now(); this.save(p);
    return { token, user: this.myself(p) };
  }
  private async newPassword(p: Person, k: string) {
    p.hash = await sha(p.salt + k); this.save(p);
    this.signOutEverywhere(p.id);
    return this.begin(p);
  }
  private signOutEverywhere(id: string) {
    for (const x of this.store.all<Doc & { person: string }>('sessions')) if (x.person === id) this.store.drop('sessions', x.id);
    this.o.send(id, { type: 'signed-out' });
  }
  private spend(me: Person, amount: number) { if (me.coins < amount) throw new Problem(`You need ${amount} coins and have ${me.coins}. You can collect ${DAILY_COINS} every day.`, 'coins'); me.coins -= amount; }
  /** True the first time only, so liking and unliking again earns nothing. */
  private once(me: Person, what: string) { const id = `${me.id} ${what}`; if (this.store.get('once', id)) return false; this.store.put('once', { id }); return true; }

  private update(p: Person, b: Body) {
    const n = { ...p };
    if ('name' in b) n.name = line(b.name, 'name', 40, 'Enter your name.');
    if ('location' in b) n.location = line(b.location, 'location', 40);
    if ('bio' in b) n.bio = words(b.bio, 'bio', 300);
    if ('interests' in b) { Object.assign(n, interests(b.interests)); if (n.hobbies.length < 3) throw new Problem('Pick at least 3 hobbies from the list, so there is something to match on.', 'interests'); n.isNew = false; }
    if ('language' in b) n.language = oneOf(b.language, LANGUAGES, 'language') as Language;
    if ('settings' in b) {
      const x = Object(b.settings) as Partial<Settings>;
      n.settings = { ...n.settings };
      for (const k of ['showActivity', 'inDiscover', 'sound'] as const) if (typeof x[k] === 'boolean') n.settings[k] = x[k]!;
      if (Array.isArray(x.muted)) n.settings.muted = NOTES.filter(t => t !== 'system' && x.muted!.includes(t));
    }
    if ('avatar' in b) n.avatar = this.picture(b.avatar, p.avatar);
    if (!n.circles.length && !n.isNew && p.isNew) n.circles = ['General', ...circlesFor(n.hobbies)].slice(0, 4);
    Object.assign(p, n); this.save(p);
    this.o.send(null, { type: 'changed', what: 'people' }, p.id);
  }

  /** Sample people answer by themselves, and say so. */
  private answer(p: Person, to: string, before: number) {
    const me = this.store.get<Person>('people', to)!, like = p.hobbies.map(h => HOBBIES[h].name.toLowerCase()), both = p.hobbies.filter(h => me.hobbies.includes(h)).map(h => HOBBIES[h].name.toLowerCase()), idea = suggest(me.hobbies, 6)[before % 6];
    const text = before === 0 ? `Hi ${me.name.split(' ')[0]}! I'm a sample profile, so a program is writing this. ${both.length ? `We both like ${both.slice(0, 2).join(' and ')}.` : `I'm into ${like.slice(0, 2).join(' and ')}.`}`
      : before === 1 && idea ? `Have you tried ${idea.interest.name.toLowerCase()}? ${idea.because ? `People who like ${idea.because.toLowerCase()} often enjoy it.` : 'It is popular here.'}`
      : `That is all a sample profile can say. To have a real chat, ask a friend to sign up, or open the second tab offered in Messages.`;
    this.o.later(700, () => this.o.send(to, { type: 'typing', from: p.id }));
    this.o.later(2200, () => {
      if (!this.store.get('people', to) || !this.store.get('people', p.id) || this.apart(p.id, to)) return;
      const m: MessageDoc = { id: this.newId(), from: p.id, to, text, at: this.stamp(), seen: false, auto: true, hiddenFor: [] };
      this.store.put('messages', m);
      this.o.send(to, { type: 'message', message: this.showMessage(m) });
    });
  }

  private dropPost(p: PostDoc) {
    this.store.drop('posts', p.id);
    if (p.image) this.store.dropPicture(p.image);
    this.o.send(null, { type: 'changed', what: 'feed' });
  }

  /** Deletes a person and everything they wrote. */
  private forget(p: Person) {
    const s = this.store, id = p.id;
    this.signOutEverywhere(id);
    for (const x of s.all<PostDoc>('posts')) {
      if (x.author === id) { this.dropPost(x); continue; }
      const votes = x.poll?.options.some(o => o.votes.includes(id));
      if (!votes && !x.likes.includes(id) && !x.comments.some(c => c.author === id)) continue;
      x.likes = x.likes.filter(l => l !== id); x.comments = x.comments.filter(c => c.author !== id);
      for (const o of x.poll?.options ?? []) o.votes = o.votes.filter(v => v !== id);
      s.put('posts', x);
    }
    for (const x of s.all<StoryDoc>('stories')) if (x.author === id) { s.drop('stories', x.id); s.dropPicture(x.image); } else if (x.seen.includes(id)) { x.seen = x.seen.filter(y => y !== id); s.put('stories', x); }
    for (const x of s.all<EventDoc>('events')) if (x.host === id) { s.drop('events', x.id); if (x.image) s.dropPicture(x.image); } else if (x.going.includes(id)) { x.going = x.going.filter(g => g !== id); s.put('events', x); }
    for (const x of s.all<LinkDoc>('links')) if (x.from === id || x.to === id) s.drop('links', x.id);
    for (const x of s.all<MessageDoc>('messages')) if (x.from === id || x.to === id) s.drop('messages', x.id);
    for (const x of s.all<NoteDoc>('notes')) if (x.from === id || x.to === id) s.drop('notes', x.id);
    for (const x of s.all<ReportDoc>('reports')) if (x.by === id || x.author === id) s.drop('reports', x.id);
    for (const kind of ['tries', 'once']) for (const x of s.all(kind)) if (x.id.includes(id)) s.drop(kind, x.id);
    if (p.avatar) s.dropPicture(p.avatar);
    s.drop('people', id);
    this.o.send(null, { type: 'changed', what: 'people' }, id);
  }

  /** Once a day: removes old sessions, stories and notifications, and accounts nobody used for 60 days. */
  tidy() {
    const s = this.store, now = this.o.now(), sample = (id: string) => s.get<Person>('people', id)?.sample;
    for (const x of s.all<Doc & { until: number }>('sessions')) if (x.until < now) s.drop('sessions', x.id);
    for (const x of s.all<StoryDoc>('stories')) if (x.at < now - DAY && !sample(x.author)) { s.drop('stories', x.id); s.dropPicture(x.image); }
    for (const x of s.all<NoteDoc>('notes')) if (x.at < now - 60 * DAY) s.drop('notes', x.id);
    for (const x of s.all<EventDoc>('events')) if (!x.weekly && x.start < now - 30 * DAY) { s.drop('events', x.id); if (x.image) s.dropPicture(x.image); }
    for (const x of s.all<Doc & { at: number[] }>('tries')) if (!x.at.some(t => t > now - DAY)) s.drop('tries', x.id);
    for (const p of s.all<Person>('people')) if (!p.sample && !p.admin && p.active < now - 60 * DAY && !this.o.online().has(p.id)) this.forget(p);
  }
}

const short = (t: string, most = 40) => (t.length > most ? `${t.slice(0, most - 1).trimEnd()}…` : t);
const circlesFor = (hobbies: number[]) => {
  const of: Partial<Record<Category, string>> = { Art: 'Art', Tech: 'Tech', Music: 'Music', Outdoors: 'Outdoors', Science: 'Science', Sport: 'Sport', Culture: 'Books' }, n = new Map<string, number>();
  for (const h of hobbies) { const c = of[HOBBIES[h].category!]; if (c) n.set(c, (n.get(c) ?? 0) + 1); }
  return [...n].sort((a, b) => b[1] - a[1]).map(x => x[0]);
};
export function blank(id: string, username: string, name: string, now: number): Person {
  return { id, username, name, avatar: '', bio: '', location: '', hobbies: [], tags: [], salt: '', hash: '', recovery: '', joined: now, active: now, language: 'en-US', points: 0, coins: 50, coinDay: '', circles: [], saved: [], hidden: [], passed: [],
    days: {}, settings: { showActivity: true, inDiscover: true, sound: false, muted: [] }, verified: false, admin: false, suspended: false, warnings: 0, sample: false, isNew: true };
}
export { circlesFor };
