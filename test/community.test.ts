// The rules, tested through the same API the app uses, with everything kept in memory.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Community, HOBBIES, MemoryStore, stretch, type Chat, type Event, type Live, type Me, type Note, type Overview, type Post, type User } from '../src/index.ts';

const DAY = 24 * 3600e3, PICTURE = `data:image/png;base64,${'A'.repeat(400)}`;
function site(options = {}) {
  let now = Date.UTC(2026, 11, 26, 9);
  const heard: { to: string | null; data: Live; about?: string }[] = [], later: (() => void)[] = [], store = new MemoryStore(), online = new Set<string>();
  const community = new Community(store, { now: () => now, send: (to, data, about) => heard.push({ to, data, about }), online: () => online, later: (_, fn) => later.push(fn), admins: 'first', signUpsPerHour: 100, ...options });
  const call = async (token: string | null, method: string, path: string, body?: unknown) => community.handle({ method, path: `/api/v1${path}`, body, token, from: 'here' });
  const join = async (name: string, hobbies = [1, 2, 3]) => {
    const username = name.toLowerCase(), key = '0'.repeat(63) + (name.length % 10);
    const r = await call(null, 'POST', '/auth/register', { name, username, key });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    let { token, user, recoveryCode } = r.body as { token: string; user: Me; recoveryCode: string };
    const ok = async <T,>(method: string, path: string, body?: unknown) => { const x = await call(token, method, path, body); assert.equal(x.status, 200, `${method} ${path}: ${JSON.stringify(x.body)}`); return x.body as T; };
    const no = async (method: string, path: string, body?: unknown) => { const x = await call(token, method, path, body); assert.notEqual(x.status, 200, `${method} ${path} should be refused`); return { status: x.status, ...(x.body as { field: string; message: string }) }; };
    if (hobbies.length) await ok('PATCH', '/users/me', { interests: hobbies.map(hobby => ({ hobby })) });
    return { id: user.id, username, key, token, recoveryCode, ok, no, me: () => ok<Me>('GET', '/auth/me'), as: (t: string) => { token = t; } };
  };
  return { call, join, heard, store, community, online, pass: (ms: number) => { now += ms; }, runLater: () => later.splice(0).forEach(f => f()) };
}
type Someone = Awaited<ReturnType<ReturnType<typeof site>['join']>>;
const friends = async (a: Someone, b: Someone) => { await a.ok('POST', `/users/${b.id}/connect`); await b.ok('POST', `/users/${a.id}/connect`); };

test('sign up, sign in, change and reset the password', async () => {
  const s = site(), a = await s.join('Asha');
  assert.equal((await s.call(null, 'POST', '/auth/register', { name: 'x', username: 'ASHA', key: a.key })).status, 400);
  for (const username of ['ab', 'a b c', '<b>', 'x'.repeat(21)]) assert.equal((await s.call(null, 'POST', '/auth/register', { name: 'x', username, key: a.key })).status, 400, username);
  assert.equal((await s.call(null, 'POST', '/auth/register', { name: 'x', username: 'plain', key: 'my password' })).status, 400);
  assert.equal((await s.call(null, 'POST', '/auth/login', { username: 'asha', key: 'f'.repeat(64) })).status, 400);
  const second = (await s.call(null, 'POST', '/auth/login', { username: ' Asha ', key: a.key })).body as { token: string };
  assert.equal((await s.call(second.token, 'GET', '/auth/me')).status, 200);

  const next = '1'.repeat(64), other = '2'.repeat(64);
  assert.equal((await a.no('POST', '/auth/change-password', { current: other, key: next })).field, 'current');
  const changed = await a.ok<{ token: string }>('POST', '/auth/change-password', { current: a.key, key: next });
  assert.equal((await s.call(second.token, 'GET', '/auth/me')).status, 401, 'other devices are signed out');
  assert.equal((await s.call(changed.token, 'GET', '/auth/me')).status, 200);
  assert.equal((await s.call(null, 'POST', '/auth/reset-password', { username: 'asha', code: 'AAAA-AAAA-AAAA-AAAA', key: other })).status, 400);
  assert.equal((await s.call(null, 'POST', '/auth/reset-password', { username: 'asha', code: a.recoveryCode.toLowerCase().replaceAll('-', ' '), key: other })).status, 200);
  assert.equal((await s.call(null, 'POST', '/auth/login', { username: 'asha', key: next })).status, 400);
  assert.equal((await s.call(null, 'POST', '/auth/login', { username: 'asha', key: other })).status, 200);
  assert.ok(!JSON.stringify([...s.store.all('people'), ...s.store.all('sessions')]).includes(a.recoveryCode) && !JSON.stringify(s.store.all('people')).includes(other), 'neither is stored as it is');
});

test('sample profiles cannot be signed in to, and guessing is limited', async () => {
  const s = site();
  assert.equal((await s.call(null, 'POST', '/auth/login', { username: 'sarah.sample', key: '' })).status, 400);
  assert.equal((await s.call(null, 'POST', '/auth/reset-password', { username: 'sarah.sample', code: '', key: '1'.repeat(64) })).status, 400);
  await s.join('Asha');
  let status = 0;
  for (let i = 0; i < 11; i++) status = (await s.call(null, 'POST', '/auth/login', { username: 'asha', key: 'f'.repeat(64) })).status;
  assert.equal(status, 429);
});

test('without a session nothing but the front door answers', async () => {
  const s = site(), post = (await (await s.join('Asha')).ok<{ posts: Post[] }>('GET', '/posts/feed')).posts[0];
  for (const [m, p] of [['GET', '/posts/feed'], ['GET', '/chats'], ['GET', '/users/s-sarah'], ['POST', `/posts/${post.id}/like`], ['GET', '/admin/overview'], ['DELETE', '/auth/account']]) assert.equal((await s.call('wrong', m, p)).status, 401, p);
  assert.equal((await s.call(null, 'GET', '/status')).status, 200);
  assert.equal((await s.call(null, 'GET', '/users/%E0%A4%A')).status, 400);
  assert.equal((await s.call(null, 'GET', '/nothing')).status, 404);
});

test('a new person is shown to others only after picking hobbies', async () => {
  const s = site(), a = await s.join('Asha'), b = await s.join('Bikash', []);
  const list = () => a.ok<User[]>('GET', '/users/recommended');
  assert.ok(!(await list()).some(u => u.id === b.id));
  assert.equal((await b.no('PATCH', '/users/me', { interests: [{ hobby: 1 }, { name: 'Kites' }] })).field, 'interests');
  await b.ok('PATCH', '/users/me', { interests: [{ hobby: 1 }, { hobby: 2 }, { name: 'reading' }, { name: 'Kites' }, { name: 'kites' }, { hobby: 99 }] });
  assert.deepEqual((await b.me()).interests.map(i => i.name), [HOBBIES[1].name, HOBBIES[2].name, 'Reading', 'kites']);
  const all = await list(), seen = all.find(u => u.id === b.id)!;
  assert.deepEqual(seen.shared, [HOBBIES[1].name, HOBBIES[2].name]);
  assert.ok(all.every((u, i) => !i || all[i - 1].matchScore! >= u.matchScore!), 'best match first');
  assert.ok(!/hash|salt|recovery|coins|passed/.test(JSON.stringify(all)), 'private fields stay private');
});

test('connecting takes two people, and either can end it', async () => {
  const s = site(), a = await s.join('Asha'), b = await s.join('Bikash');
  assert.equal((await a.ok<{ link: string }>('POST', `/users/${b.id}/connect`)).link, 'asked');
  assert.deepEqual((await b.ok<User[]>('GET', '/users/requests')).map(u => [u.id, u.link]), [[a.id, 'asks']]);
  assert.equal((await b.ok<Note[]>('GET', '/notifications'))[0].type, 'connect');
  assert.equal((await b.ok<{ link: string }>('POST', `/users/${a.id}/connect`)).link, 'friends');
  assert.deepEqual((await a.ok<User[]>('GET', '/users/friends')).map(u => u.id), [b.id]);
  await a.ok('DELETE', `/users/${b.id}/connect`);
  assert.deepEqual(await b.ok<User[]>('GET', '/users/friends'), []);
  await a.no('POST', `/users/${a.id}/connect`);
  await a.no('POST', '/users/nobody/connect');
});

test('chat: live, private, and nothing gets through a block', async () => {
  const s = site(), a = await s.join('Asha'), b = await s.join('Bikash'), c = await s.join('Chandra');
  await a.ok('POST', `/chats/${b.id}/messages`, { text: ' Namaste ' });
  assert.deepEqual(s.heard.filter(h => h.data.type === 'message').map(h => h.to), [b.id, a.id]);
  const [chat] = await b.ok<Chat[]>('GET', '/chats');
  assert.deepEqual([chat.user.id, chat.unread, chat.messages[0].text], [a.id, 1, 'Namaste']);
  await b.ok('POST', `/chats/${a.id}/seen`);
  assert.equal((await a.ok<Chat[]>('GET', '/chats'))[0].messages[0].seen, true);
  assert.deepEqual(await c.ok('GET', '/chats'), []);
  await a.no('POST', `/chats/${b.id}/messages`, { text: '   ' });
  await a.no('POST', `/chats/${b.id}/messages`, { text: 'x'.repeat(501) });

  await a.ok('DELETE', `/chats/${b.id}`);
  assert.deepEqual([(await a.ok<Chat[]>('GET', '/chats')).length, (await b.ok<Chat[]>('GET', '/chats')).length], [0, 1], 'clearing a chat is for one side only');

  const post = await a.ok<Post>('POST', '/posts', { content: 'hello', circle: 'General' });
  await b.ok('POST', `/users/${a.id}/block`);
  for (const [m, p] of [['POST', `/chats/${b.id}/messages`], ['GET', `/users/${b.id}`], ['POST', `/users/${b.id}/connect`], ['POST', `/users/${b.id}/gift`], ['POST', `/chats/${b.id}/typing`]]) assert.equal((await a.no(m, p, { text: 'x', amount: 10 })).status, 404, p);
  await b.no('POST', `/posts/${post.id}/like`);
  assert.deepEqual([(await b.ok<Chat[]>('GET', '/chats')).length, (await b.ok<Post[]>('GET', `/users/${a.id}/posts`)).length], [0, 0]);
  await a.ok('DELETE', `/users/blocked/${b.id}`);
  assert.equal((await a.no('GET', `/users/${b.id}`)).status, 404, 'only the person who blocked can undo it');
  await b.ok('DELETE', `/users/blocked/${a.id}`);
  await a.ok('GET', `/users/${b.id}`);
});

test('sample people accept at once and answer, saying what they are', async () => {
  const s = site(), a = await s.join('Asha');
  assert.equal((await a.ok<{ link: string }>('POST', '/users/s-sarah/connect')).link, 'friends');
  for (let i = 0; i < 3; i++) { s.pass(5000); await a.ok('POST', '/chats/s-sarah/messages', { text: 'Hi' }); s.runLater(); }
  const said = (await a.ok<Chat[]>('GET', '/chats'))[0].messages.filter(m => m.from === 's-sarah');
  assert.equal(said.length, 3);
  assert.ok(said.every(m => m.auto) && /sample profile/.test(said[0].text));
});

test('posts: likes, comments, votes, saving and deleting', async () => {
  const s = site(), a = await s.join('Asha'), b = await s.join('Bikash');
  const p = await a.ok<Post>('POST', '/posts', { content: 'Tea or coffee? #tea', circle: 'Food', poll: { question: 'Which?', options: ['Tea', 'Coffee', ''] } });
  assert.equal((await b.ok<Post>('POST', `/posts/${p.id}/like`)).likes, 1);
  assert.equal((await b.ok<Post>('POST', `/posts/${p.id}/like`)).likes, 0);
  await b.ok('POST', `/posts/${p.id}/like`);
  assert.equal((await a.ok<Note[]>('GET', '/notifications')).filter(n => n.type === 'like').length, 1, 'liking twice tells the author once');
  const voted = await b.ok<Post>('POST', `/polls/${p.id}/vote`, { optionId: '0' });
  assert.deepEqual([voted.poll!.myVote, voted.poll!.totalVotes], ['0', 1]);
  await b.no('POST', `/polls/${p.id}/vote`, { optionId: '1' });
  await b.no('POST', `/polls/${p.id}/vote`, { optionId: '7' });
  const c = (await b.ok<Post>('POST', `/posts/${p.id}/comments`, { text: 'Tea' })).comments[0];
  await a.no('DELETE', '/posts/sample-post-0');
  assert.equal((await b.no('DELETE', `/posts/${p.id}`)).status, 403);
  await b.ok('POST', `/posts/${p.id}/save`);
  assert.deepEqual((await b.ok<{ posts: Post[] }>('GET', '/posts/feed?only=saved')).posts.map(x => x.id), [p.id]);
  assert.deepEqual((await b.ok<{ topics: unknown[] }>('GET', '/circles/Food')).topics, [{ tag: '#tea', posts: 1 }, { tag: '#baking', posts: 1 }]);
  assert.equal((await a.ok<Post>('DELETE', `/posts/${p.id}/comments/${c.id}`)).comments.length, 0);
  await a.ok('DELETE', `/posts/${p.id}`);
  assert.equal((await b.no('GET', `/posts/${p.id}`)).status, 404);
  for (const bad of [{ content: ' ', circle: 'Food' }, { content: 'x', circle: 'Nowhere' }, { content: 'x', circle: 'toString' }, { content: 'x', circle: 'Food', poll: { question: 'q', options: ['same', 'same'] } }, { content: 'x', circle: 'Food', image: 'https://example.com/a.png' }, { content: 'x', circle: 'Food', image: 'data:image/svg+xml;base64,AAAA' }]) await a.no('POST', '/posts', bad);
  assert.equal((await a.no('GET', '/circles/__proto__')).status, 404);
});

test('the feed comes in pages without repeats, with boosted posts first', async () => {
  const s = site(), a = await s.join('Asha');
  const mine = await a.ok<Post>('POST', '/posts', { content: 'first', circle: 'General' });
  for (let i = 0; i < 15; i++) { s.pass(11e3); await a.ok('POST', '/posts', { content: `n${i}`, circle: 'General' }); }
  await a.ok('POST', `/posts/${mine.id}/boost`);
  assert.equal((await a.me()).coins, 0);
  await a.no('POST', `/posts/${mine.id}/boost`);
  const ids: string[] = [];
  for (let page = 1, more = true; more; page++) { const r = await a.ok<{ posts: Post[]; more: boolean }>('GET', `/posts/feed?page=${page}`); ids.push(...r.posts.map(p => p.id)); more = r.more; }
  assert.equal(ids[0], mine.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(ids.length, s.store.all('posts').length);
});

test('coins are earned, given and spent, and never appear from nothing', async () => {
  const s = site(), a = await s.join('Asha'), b = await s.join('Bikash'), total = async () => (await a.me()).coins + (await b.me()).coins;
  assert.equal(await total(), 100);
  await a.ok('POST', `/users/${b.id}/gift`, { amount: 50 });
  assert.deepEqual([(await a.me()).coins, (await b.me()).coins], [0, 100]);
  assert.equal((await a.no('POST', `/users/${b.id}/gift`, { amount: 10 })).field, 'coins');
  for (const amount of [-50, 0, 11, '1e9', null]) await b.no('POST', `/users/${a.id}/gift`, { amount });
  await a.ok('POST', '/coins/daily');
  await a.no('POST', '/coins/daily');
  s.pass(DAY);
  await a.ok('POST', '/coins/daily');
  assert.equal(await total(), 140);
  await a.no('PATCH', '/users/me', { name: '' });
  await a.ok('PATCH', '/users/me', { coins: 999, isAdmin: true, admin: true, verified: true, points: 9999 });
  await b.ok('PATCH', '/users/me', { admin: true, verified: true });
  assert.deepEqual([(await a.me()).coins, (await b.me()).isAdmin, (await b.me()).isVerified], [40, false, false]);
});

test('points stop at the daily limit and repeated likes earn nothing', async () => {
  const s = site(), a = await s.join('Asha');
  for (let i = 0; i < 6; i++) { s.pass(11e3); await a.ok('POST', '/posts/sample-post-0/like'); }
  assert.equal((await a.me()).points, 2);
  for (let i = 0; i < 12; i++) await a.ok('POST', '/posts', { content: `${i}`, circle: 'General' });
  assert.deepEqual([(await a.me()).points, (await a.me()).level], [200, 3]);
  assert.ok((await a.me()).badges.some(b => b.id === 'hello'));
});

test('events: host, join, cancel; weekly sample events are always ahead', async () => {
  const s = site(), a = await s.join('Asha'), b = await s.join('Bikash'), start = Date.UTC(2027, 0, 3);
  for (const bad of [{ start: 1 }, { start: 'soon' }, { start: start + 800 * DAY }, { title: '' }, { category: 'Crime' }, { location: '' }]) await a.no('POST', '/events', { title: 'Walk', start, location: 'Panauti', category: 'Outdoors', ...bad });
  const e = await a.ok<Event>('POST', '/events', { title: 'Walk', start, location: 'Panauti', category: 'Outdoors' });
  assert.deepEqual([e.attendees, e.joined], [1, true]);
  assert.equal((await b.ok<Event>('POST', `/events/${e.id}/join`)).attendees, 2);
  assert.equal((await b.no('DELETE', `/events/${e.id}`)).status, 403);
  await a.ok('DELETE', `/events/${e.id}`);
  assert.match((await b.ok<Note[]>('GET', '/notifications'))[0].text, /cancelled/);
  s.pass(200 * DAY);
  const c = await s.join('Chandra'), list = await c.ok<Event[]>('GET', '/events');
  assert.equal(list.length, 6);
  assert.ok(list.every(x => x.start > start + 180 * DAY));
});

test('stories last a day', async () => {
  const s = site(), a = await s.join('Asha'), b = await s.join('Bikash'), mine = async () => (await b.ok<{ author: { id: string }; id: string }[]>('GET', '/stories')).filter(x => x.author.id === a.id);
  await a.ok('POST', '/stories', { image: PICTURE });
  const [story] = await mine();
  await b.ok('POST', `/stories/${story.id}/seen`);
  s.pass(DAY + 1);
  assert.equal((await mine()).length, 0);
  assert.equal(s.store.pictures.size, 1);
  s.community.tidy();
  assert.equal(s.store.pictures.size, 0);
});

test('running the site: only admins, and every switch works', async () => {
  const s = site(), boss = await s.join('Asha'), b = await s.join('Bikash'), c = await s.join('Chandra');
  assert.deepEqual([(await boss.me()).isAdmin, (await b.me()).isAdmin], [true, false]);
  for (const [m, p] of [['GET', '/admin/overview'], ['PATCH', '/admin/settings'], ['POST', `/admin/users/${c.id}/delete`], ['POST', `/admin/verifications/${b.id}`]]) assert.equal((await b.no(m, p, { approve: true })).status, 403, p);

  await b.ok('POST', '/users/verify', { note: 'I run the photo walks.' });
  assert.equal((await boss.ok<Overview>('GET', '/admin/overview')).verifications[0].note, 'I run the photo walks.');
  await boss.ok('POST', `/admin/verifications/${b.id}`, { approve: true });
  assert.equal((await b.me()).isVerified, true);

  const p = await c.ok<Post>('POST', '/posts', { content: 'buy my thing', circle: 'General' });
  await b.ok('POST', '/reports', { kind: 'post', target: p.id, reason: 'Spam or misleading' });
  await b.no('POST', '/reports', { kind: 'post', target: 'x', reason: 'Spam or misleading' });
  const [r] = (await boss.ok<Overview>('GET', '/admin/overview')).reports;
  assert.deepEqual([r.about, r.status], ['buy my thing', 'pending']);
  await boss.ok('PUT', `/admin/reports/${r.id}/remove`);
  assert.equal((await b.no('GET', `/posts/${p.id}`)).status, 404);

  await boss.ok('POST', `/admin/users/${c.id}/suspend`);
  await c.no('GET', '/auth/me');
  assert.equal((await s.call(null, 'POST', '/auth/login', { username: 'chandra', key: c.key })).status, 403);
  await boss.no('POST', `/admin/users/${boss.id}/delete`);
  await boss.ok('PATCH', '/admin/settings', { maintenance: true, registration: false, pictures: false });
  assert.equal((await b.no('POST', '/posts', { content: 'x', circle: 'General' })).status, 503);
  await b.ok('GET', '/posts/feed');
  assert.equal((await s.call(null, 'POST', '/auth/register', { name: 'x', username: 'dipa', key: b.key })).status, 403);
  await boss.ok('PATCH', '/admin/settings', { maintenance: false });
  assert.equal((await b.no('PATCH', '/users/me', { avatar: PICTURE })).status, 403);
});

test('deleting an account leaves nothing behind', async () => {
  const s = site(), a = await s.join('Asha'), b = await s.join('Bikash');
  await friends(a, b);
  await b.ok('PATCH', '/users/me', { avatar: PICTURE });
  const p = await a.ok<Post>('POST', '/posts', { content: 'hi', circle: 'General', poll: { question: 'q', options: ['1', '2'] } }), e = await b.ok<Event>('POST', '/events', { title: 'Walk', start: Date.UTC(2027, 0, 3), location: 'x', category: 'Art', image: PICTURE });
  await a.ok('POST', `/events/${e.id}/join`); await b.ok('POST', '/posts', { content: 'mine', circle: 'General', image: PICTURE });
  for (const [path, body] of [[`/posts/${p.id}/like`], [`/posts/${p.id}/comments`, { text: 'hey' }], [`/polls/${p.id}/vote`, { optionId: 0 }], [`/chats/${a.id}/messages`, { text: 'hey' }], ['/events/sample-event-0/join'], ['/stories/sample-story-sarah/seen'], ['/reports', { kind: 'user', target: a.id, reason: 'Other' }]] as [string, unknown?][]) await b.ok('POST', path, body);
  await b.ok('DELETE', '/auth/account');
  const left = ['people', 'posts', 'stories', 'events', 'links', 'messages', 'notes', 'reports', 'sessions', 'tries', 'once'].filter(k => JSON.stringify(s.store.all(k)).includes(b.id));
  assert.deepEqual([left, s.store.pictures.size], [[], 0]);
  assert.ok(s.heard.some(h => h.to === b.id && h.data.type === 'signed-out'));
  await a.ok('GET', '/posts/feed');
});

test('unused accounts are removed after 60 days, and used ones are not', async () => {
  const s = site(), boss = await s.join('Asha'), b = await s.join('Bikash'), c = await s.join('Chandra');
  s.pass(29 * DAY); await c.ok('GET', '/auth/me');
  s.pass(32 * DAY); s.community.tidy();
  assert.deepEqual([boss, b, c].map(x => !!s.store.get('people', x.id)), [true, false, true]);
});

test('the browser turns a password into the same key every time', async () => {
  const [a, b, c] = await Promise.all([stretch('correct horse', 'Asha '), stretch('correct horse', 'asha'), stretch('correct horse', 'bikash')]);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('the setting names the admins, also people who signed up before', async () => {
  const s = site({ admins: [] }), a = await s.join('Asha'), b = await s.join('Bikash');
  assert.equal((await a.me()).isAdmin, false);
  const later = new Community(s.store, { admins: ['asha'] }), who = async (token: string) => ((await later.handle({ method: 'GET', path: '/api/v1/auth/me', token })).body as Me).isAdmin;
  assert.deepEqual([await who(a.token), await who(b.token)], [true, false]);
  const without = new Community(s.store, { admins: ['bikash'] });
  assert.equal(((await without.handle({ method: 'GET', path: '/api/v1/auth/me', token: a.token })).body as Me).isAdmin, false);
});
