// Starts the real server on this computer (Cloudflare's own runtime) and uses it over HTTP and WebSocket like the app does.
import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const PORT = 8790, API = `http://127.0.0.1:${PORT}/api/v1`, folder = mkdtempSync(join(tmpdir(), 'companion-')), SITE = 'https://sushan-adhikari.github.io';
let server: ChildProcess, log = '';
const start = () => {
  server = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--ip', '127.0.0.1', '--inspector-port', '0', '--persist-to', folder, '--var', 'SIGN_UPS_PER_HOUR:6', '--var', 'PICTURES:on', '--var', 'ADMINS:boss'], { env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }, detached: true });
  for (const s of [server.stdout!, server.stderr!]) s.on('data', d => { log += d; });
};
const stop = () => new Promise(done => { server.on('exit', done); process.kill(-server.pid!, 'SIGINT'); });
const ready = async () => { for (let i = 0; i < 160; i++) { try { if ((await fetch(`${API}/status`)).ok) return; } catch { /* not yet */ } await new Promise(r => setTimeout(r, 250)); } throw new Error(`the server did not start\n${log}`); };
before(async () => { start(); await ready(); });
after(async () => { await stop(); rmSync(folder, { recursive: true, force: true }); });

const call = async (token: string | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(API + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers } });
  return { status: r.status, headers: r.headers, body: await r.json() as any };
};
const key = 'ab'.repeat(32);
const signUp = async (username: string) => { const r = await call(null, 'POST', '/auth/register', { name: username, username, key }); assert.equal(r.status, 200, JSON.stringify(r.body)); return { id: r.body.user.id as string, token: r.body.token as string, admin: r.body.user.isAdmin as boolean }; };
async function page(token: string) {
  const ws = new WebSocket(`${API.replace('http', 'ws')}/live`), heard: any[] = [], waiting: { type: string; done: (m: any) => void }[] = [];
  let closed = false;
  ws.onclose = () => { closed = true; };
  ws.onmessage = e => { const m = JSON.parse(e.data as string), i = waiting.findIndex(w => w.type === m.type); if (i >= 0) waiting.splice(i, 1)[0].done(m); else heard.push(m); };
  await new Promise(r => { ws.onopen = r; });
  ws.send(JSON.stringify({ token }));
  const next = (type: string) => { const i = heard.findIndex(m => m.type === type); return i >= 0 ? Promise.resolve(heard.splice(i, 1)[0]) : new Promise<any>((done, no) => { const t = setTimeout(() => no(new Error(`no ${type} came`)), 6000); waiting.push({ type, done: m => { clearTimeout(t); done(m); } }); }); };
  return { ws, heard, next, closed: () => closed };
}
let a: Awaited<ReturnType<typeof signUp>>, b: typeof a;

test('two people connect, see each other online, chat live, and it survives a restart', async () => {
  a = await signUp('asha'); b = await signUp('bikash');
  const one = await page(a.token); await one.next('ready');
  await call(a.token, 'POST', `/users/${b.id}/connect`); await call(b.token, 'POST', `/users/${a.id}/connect`);
  assert.equal((await one.next('note')).note.type, 'connect');
  const two = await page(b.token); await two.next('ready');
  assert.deepEqual(await one.next('here'), { type: 'here', id: b.id, here: true });
  assert.equal((await call(a.token, 'GET', `/users/${b.id}`)).body.isOnline, true);
  await call(a.token, 'POST', `/chats/${b.id}/typing`);
  assert.equal((await two.next('typing')).from, a.id);
  await call(a.token, 'POST', `/chats/${b.id}/messages`, { text: 'Namaste' });
  assert.equal((await two.next('message')).message.text, 'Namaste');
  await call(b.token, 'POST', `/chats/${a.id}/seen`);
  assert.equal((await one.next('seen')).by, b.id);
  two.ws.close();
  assert.equal((await one.next('here')).here, false);
  one.ws.close();

  await stop(); start(); await ready();
  assert.equal((await call(b.token, 'GET', '/chats')).body[0].messages[0].text, 'Namaste');
  assert.equal((await call(null, 'POST', '/auth/login', { username: 'asha', key })).status, 200);
});

test('a page with a wrong or ended session hears nothing', async () => {
  const bad = await page('wrong'); await bad.next('signed-out');
  const login = (await call(null, 'POST', '/auth/login', { username: 'bikash', key })).body.token, open = await page(login), stay = await page(b.token);
  await open.next('ready'); await stay.next('ready');
  const changed = await call(login, 'POST', '/auth/change-password', { current: key, key: 'cd'.repeat(32) });
  assert.equal(changed.status, 200);
  await open.next('signed-out'); await stay.next('signed-out');
  await call(a.token, 'POST', `/chats/${b.id}/messages`, { text: 'secret' });
  await new Promise(r => setTimeout(r, 300));
  assert.ok(open.closed() && ![...open.heard, ...stay.heard].some(m => m.type === 'message'));
  b.token = changed.body.token;
});

test('pictures are kept, served as pictures only, and removed with the post', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const post = (await call(a.token, 'POST', '/posts', { content: '', circle: 'General', image: `data:image/png;base64,${png}` })).body, url = `http://127.0.0.1:${PORT}${post.image}`;
  const r = await fetch(url);
  assert.deepEqual([r.headers.get('content-type'), r.headers.get('x-content-type-options'), Buffer.from(await r.arrayBuffer()).toString('base64')], ['image/png', 'nosniff', png]);
  await call(a.token, 'DELETE', `/posts/${post.id}`);
  assert.equal((await fetch(url)).status, 404);
  assert.equal((await call(a.token, 'POST', '/posts', { content: 'x', circle: 'General', image: `data:image/png;base64,${'A'.repeat(430_000)}` })).status, 413);
});

test('only known sites may use the server, broken requests are refused, sign-ups are limited', async () => {
  assert.equal((await call(null, 'GET', '/status', undefined, { Origin: SITE })).headers.get('access-control-allow-origin'), SITE);
  assert.equal((await call(null, 'GET', '/status', undefined, { Origin: 'https://example.com' })).status, 403);
  for (const body of ['{', 'null', '[]', '"x"']) { const s = (await fetch(`${API}/auth/register`, { method: 'POST', body })).status; assert.ok(s >= 400 && s < 500, `${body}: ${s}`); }
  assert.equal((await signUp('boss')).admin, true);
  assert.equal((await call(a.token, 'GET', '/admin/overview')).status, 403);
  let last = 200;
  for (let i = 0; i < 6 && last === 200; i++) last = (await call(null, 'POST', '/auth/register', { name: 'x', username: `extra${i}`, key })).status;
  assert.equal(last, 429);
});

test('with Turnstile, signing up needs a solved check', async () => {
  // the keys Cloudflare publishes for tests: one always passes, one always fails
  const folders: string[] = [], run = async (port: number, secret: string) => {
    const at = mkdtempSync(join(tmpdir(), 'companion-')); folders.push(at);
    const child = spawn('npx', ['wrangler', 'dev', '--port', String(port), '--ip', '127.0.0.1', '--inspector-port', '0', '--persist-to', at, '--var', 'TURNSTILE_SITE_KEY:1x00000000000000000000AA', '--var', `TURNSTILE_SECRET:${secret}`], { env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' }, detached: true, stdio: 'ignore' });
    const api = `http://127.0.0.1:${port}/api/v1`;
    for (let i = 0; i < 160; i++) { try { if ((await fetch(`${api}/status`)).ok) break; } catch { /* not yet */ } await new Promise(r => setTimeout(r, 250)); }
    const join_ = async (username: string, human?: string) => { const r = await fetch(`${api}/auth/register`, { method: 'POST', body: JSON.stringify({ name: 'x', username, key, human }) }); return { status: r.status, body: await r.json() as any }; };
    return { child, api, join: join_ };
  };
  const [passes, fails] = await Promise.all([run(8792, '1x0000000000000000000000000000000AA'), run(8793, '2x0000000000000000000000000000000AA')]);
  try {
    assert.equal((await (await fetch(`${passes.api}/status`)).json() as any).check, '1x00000000000000000000AA');
    const none = await passes.join('nobody');
    assert.deepEqual([none.status, none.body.field], [403, 'human']);
    assert.equal((await passes.join('somebody', 'XXXX.DUMMY.TOKEN.XXXX')).status, 200);
    assert.equal((await fails.join('program', 'XXXX.DUMMY.TOKEN.XXXX')).status, 403);
    assert.equal((await (await fetch(`${fails.api}/status`)).json() as any).people, 0);
    assert.equal((await call(null, 'GET', '/status')).body.check, undefined);
  } finally {
    for (const { child } of [passes, fails]) await new Promise(done => { child.on('exit', done); process.kill(-child.pid!, 'SIGINT'); });
    for (const f of folders) rmSync(f, { recursive: true, force: true });
  }
});
