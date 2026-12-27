// The server: Cloudflare Workers with one Durable Object, which holds the SQLite database and every open WebSocket.
import { DurableObject } from 'cloudflare:workers';
import { Community, type Doc } from './community.ts';
import { sha } from './crypto.ts';
import { MemoryStore } from './memory.ts';
import type { Live } from './types.ts';

interface Env { HUB: DurableObjectNamespace<Hub>; ALLOWED_ORIGINS: string; ADMINS: string; SIGN_UPS_PER_HOUR: string; PICTURES: string; TURNSTILE_SITE_KEY?: string; TURNSTILE_SECRET?: string }
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const LARGEST = 420_000, DAY = 24 * 3600e3;

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url), origin = request.headers.get('Origin');
    const known = origin && (origin === url.origin || env.ALLOWED_ORIGINS.split(' ').includes(origin));
    const cors: Record<string, string> = known ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Content-Type, Authorization', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {};
    if (origin && !known) return json({ message: 'This site may not use this server.' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (!url.pathname.startsWith('/api/v1/')) return json({ message: 'This is the server behind YourInternetCompanion. The API is under /api/v1.' }, 404);
    const checks = !!(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET);
    let reply: Response;
    if (checks && request.method === 'POST' && url.pathname === '/api/v1/auth/register' && !(await human(request.clone() as Request, env))) reply = json({ field: 'human', message: 'The check that you are a person did not work. Please try again.' }, 403);
    else reply = await env.HUB.get(env.HUB.idFromName('hub')).fetch(request);
    if (reply.webSocket) return reply;
    if (checks && url.pathname === '/api/v1/status' && reply.ok) reply = json({ ...(await reply.json<object>()), check: env.TURNSTILE_SITE_KEY });
    const out = new Response(reply.body, reply);
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
    return out;
  },
} satisfies ExportedHandler<Env>;

/** Asks Cloudflare Turnstile whether a person solved the check on the sign-up page. */
async function human(request: Request, env: Env) {
  const body = await request.text(), secret = env.TURNSTILE_SECRET!;
  if (body.length > 10_000) return false;
  let token: unknown;
  try { token = (JSON.parse(body) as { human?: unknown } | null)?.human; } catch { return false; }
  if (typeof token !== 'string' || !token || token.length > 2048) return false;
  const reply = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret, response: token, remoteip: request.headers.get('CF-Connecting-IP') ?? undefined }) });
  const r = await reply.json<{ success?: boolean; action?: string; hostname?: string }>().catch(() => ({} as { success?: boolean; action?: string; hostname?: string }));
  if (!r.success) return false;
  if (secret.startsWith('1x0000')) return true; // the published test key has no real host name
  return r.action === 'sign-up' && env.ALLOWED_ORIGINS.split(' ').some(o => new URL(o).hostname === r.hostname);
}

/** Reads from memory and writes every change through to SQLite. Pictures stay in SQLite only. */
class SqlStore extends MemoryStore {
  private sql: SqlStorage;
  constructor(sql: SqlStorage) {
    super();
    this.sql = sql;
    sql.exec('CREATE TABLE IF NOT EXISTS docs (kind TEXT, id TEXT, json TEXT NOT NULL, PRIMARY KEY (kind, id))');
    sql.exec('CREATE TABLE IF NOT EXISTS pictures (id TEXT PRIMARY KEY, type TEXT NOT NULL, data BLOB NOT NULL)');
    for (const r of sql.exec('SELECT kind, json FROM docs')) super.put(r.kind as string, JSON.parse(r.json as string) as Doc);
  }
  put(kind: string, doc: Doc) { super.put(kind, doc); this.sql.exec('INSERT OR REPLACE INTO docs VALUES (?, ?, ?)', kind, doc.id, JSON.stringify(doc)); }
  drop(kind: string, id: string) { super.drop(kind, id); this.sql.exec('DELETE FROM docs WHERE kind = ? AND id = ?', kind, id); }
  keepPicture(dataUrl: string) {
    const id = crypto.randomUUID(), [, type, data] = /^data:([^;]+);base64,(.*)$/.exec(dataUrl)!;
    this.sql.exec('INSERT INTO pictures VALUES (?, ?, ?)', id, type, Uint8Array.from(atob(data), c => c.charCodeAt(0)));
    return `/api/v1/pictures/${id}`;
  }
  dropPicture(address: string) { this.sql.exec('DELETE FROM pictures WHERE id = ?', address.split('/').pop()!); }
  picture(id: string) { return this.sql.exec('SELECT type, data FROM pictures WHERE id = ?', id).toArray()[0] as { type: string; data: ArrayBuffer } | undefined; }
}

interface Tag { id: string; token: string }
export class Hub extends DurableObject<Env> {
  private store: SqlStore;
  private community: Community;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.store = new SqlStore(ctx.storage.sql);
    this.community = new Community(this.store, {
      send: (to, data, about) => { this.send(to, data, about); }, online: () => this.online(),
      admins: env.ADMINS.split(' ').filter(Boolean), signUpsPerHour: Number(env.SIGN_UPS_PER_HOUR), pictures: env.PICTURES === 'on',
    });
    ctx.blockConcurrencyWhile(async () => { if (!(await ctx.storage.getAlarm())) await ctx.storage.setAlarm(Date.now() + DAY); });
  }

  async fetch(request: Request) {
    const url = new URL(request.url), picture = /^\/api\/v1\/pictures\/([0-9a-f-]{36})$/.exec(url.pathname);
    if (picture) {
      const p = this.store.picture(picture[1]);
      return p ? new Response(p.data, { headers: { 'Content-Type': p.type, 'Cache-Control': 'public, max-age=86400', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" } }) : json({ message: 'Not found.' }, 404);
    }
    if (url.pathname === '/api/v1/live') {
      if (request.headers.get('Upgrade') !== 'websocket') return json({ message: 'Expected a WebSocket.' }, 426);
      const [client, server] = Object.values(new WebSocketPair());
      this.ctx.acceptWebSocket(server);
      return new Response(null, { status: 101, webSocket: client });
    }
    let body: unknown;
    if (request.method !== 'GET') {
      const text = await request.text();
      if (text.length > LARGEST) return json({ message: 'That is too large.' }, 413);
      try { body = text ? JSON.parse(text) : {}; } catch { return json({ field: '', message: 'That request could not be read.' }, 400); }
    }
    const reply = await this.community.handle({ method: request.method, path: url.pathname + url.search, body, token: request.headers.get('Authorization')?.replace(/^Bearer /, ''), from: await sha(request.headers.get('CF-Connecting-IP') ?? '') });
    return json(reply.body, reply.status);
  }

  // ---- live updates ----

  private tag(ws: WebSocket) { return ws.deserializeAttachment() as Tag | null; }
  private online() { return new Set(this.ctx.getWebSockets().map(w => this.tag(w)?.id).filter((x): x is string => !!x)); }

  /** To every open page of one person, or of everybody. `about` is the person it is about, who does not need to hear it. */
  private async send(to: string | null, data: Live, about?: string) {
    const text = JSON.stringify(data);
    for (const ws of this.ctx.getWebSockets()) {
      const tag = this.tag(ws);
      if (!tag || (to ? tag.id !== to : tag.id === about)) continue;
      if (data.type === 'signed-out' && await this.community.session(tag.token)) continue;
      try { ws.send(text); if (data.type === 'signed-out') ws.close(1000); } catch { /* it is closing */ }
    }
  }
  private async here(id: string, here: boolean) {
    const friends = new Set(this.community.circleOf(id));
    if (!friends.size) return;
    for (const f of friends) await this.send(f, { type: 'here', id, here });
  }

  // a page sends its token once, and only listens after that
  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (raw === 'ping') return;
    let token = '';
    try { token = String((JSON.parse(raw as string) as { token?: unknown }).token); } catch { /* not a token */ }
    const id = token && !this.tag(ws) ? await this.community.session(token) : null;
    if (!id) { ws.send('{"type":"signed-out"}'); return ws.close(1000); }
    const first = !this.online().has(id);
    ws.serializeAttachment({ id, token } satisfies Tag);
    ws.send('{"type":"ready"}');
    if (first) await this.here(id, true);
  }
  async webSocketClose(ws: WebSocket, code: number) {
    const id = this.tag(ws)?.id;
    try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* already closed */ }
    if (id && !this.ctx.getWebSockets().some(w => w !== ws && this.tag(w)?.id === id)) await this.here(id, false);
  }
  async webSocketError(ws: WebSocket) { await this.webSocketClose(ws, 1011); }

  async alarm() { this.community.tidy(); await this.ctx.storage.setAlarm(Date.now() + DAY); }
}
