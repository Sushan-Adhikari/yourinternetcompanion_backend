# YourInternetCompanion, backend

The server behind [YourInternetCompanion](https://github.com/Sushan-Adhikari/yourinternetcompanion_frontend): accounts, hobby matching, circles, posts, events, coins, moderation and live chat.

**[Open the app](https://sushan-adhikari.github.io/yourinternetcompanion_frontend/)**

I planned this as a Spring Boot service when I made the frontend in December 2025, and only wrote it a year later. I chose TypeScript instead so that the same code can also run inside the browser. That way the public demo works even when no server is running.

## How it works

```mermaid
flowchart LR
  subgraph app [The app in a browser]
    UI[Pages] --> client[services/client.ts]
  end
  client -- "HTTP /api/v1" --> worker
  client <-- "WebSocket /api/v1/live" --> hub
  subgraph server [Cloudflare Workers]
    worker[Checks the origin] --> hub[Hub, one Durable Object]
    hub --> rules[community.ts: every rule]
    rules --> sqlite[(SQLite)]
  end
  client -. "no server set" .-> copy[community.ts in the page]
  copy -.-> storage[(localStorage)]
```

- [`src/community.ts`](src/community.ts) holds every rule and does not know where it runs. It is given a store and a way to notify people.
- [`src/worker.ts`](src/worker.ts) gives it SQLite and WebSockets. All data goes through one Durable Object, so two requests never change the same thing at once. That is right for a small community, not for a large one.
- [`src/engine.ts`](src/engine.ts) is the matching, about 80 lines without dependencies.

### Sending a message

```mermaid
sequenceDiagram
  participant A as Asha's page
  participant H as Hub
  participant B as Bikash's page
  A->>H: POST /chats/bikash/messages
  H->>H: check session, limits and blocks, then save
  H-->>A: 200, the saved message
  H-->>B: WebSocket: message
  B->>H: POST /chats/asha/seen (when the page is in view)
  H-->>A: WebSocket: seen
```

### Matching

The engine learned from the [Young People Survey](https://www.kaggle.com/datasets/miroslavsabo/young-people-survey), where 1,010 people rated 32 hobbies. It learns how much liking one hobby raises the chance of liking another (a small linear model, [EASE](https://arxiv.org/abs/1905.03375)), and compares people by their picks plus their likely tastes. An 80% match means more alike than 80 of 100 random pairs from the survey.

I tested it by showing it five hobbies of each person and hiding the rest. All choices were made on 675 people. The numbers below come from 169 others, with 95% bootstrap intervals.

| Suggesting 5 hobbies | Suggestions the person really likes |
|---|---|
| Random | 28.7% (26.7 to 30.7) |
| Most popular | 57.0% (54.0 to 60.1) |
| This engine | **60.9%** (58.1 to 63.6) |

| Choosing 5 people to match | Similarity on hidden hobbies | Similarity in music and film |
|---|---|---|
| Random people | 0.00 | 0.00 |
| Most hobbies in common | 0.043 | 0.023 |
| This engine | **0.058** (0.049 to 0.067) | **0.032** (0.025 to 0.040) |

It beats the simple methods, but the gain is small. Everyone in the survey was 15 to 30 and from Slovakia in 2013, so it may not carry over to other groups. `npm run check` downloads the survey, repeats the evaluation and fails if a number differs from [`results/evaluation.json`](results/evaluation.json).

## Run it

You need Node 22.19 or newer. No account is needed to run it on your computer.

```sh
git clone https://github.com/Sushan-Adhikari/yourinternetcompanion_backend
cd yourinternetcompanion_backend
npm ci
npm run dev            # http://localhost:8787/api/v1/status
```

To use it with the app, set `{ "url": "http://localhost:8787" }` in the frontend's `public/server.json`.

| Command | What it does |
|---|---|
| `npm test` | The rules and the matching, 23 tests |
| `npm run test:server` | Starts the real server and uses it over HTTP and WebSocket, 5 tests, including a restart |
| `npm run types` | Type check |
| `npm run check` | Repeats the evaluation on the survey |

## Put it online

It fits Cloudflare's free plan. Change the settings in [`wrangler.jsonc`](wrangler.jsonc) first:

| Setting | Meaning |
|---|---|
| `ALLOWED_ORIGINS` | Web pages that may use the server |
| `ADMINS` | Usernames that see the admin portal. Sign up first, then write your username here and deploy again |
| `SIGN_UPS_PER_HOUR` | New accounts per hour from one address |
| `PICTURES` | `on` lets people add pictures. Only switch it on if somebody looks at the reports |
| `TURNSTILE_SITE_KEY` | With a [Turnstile](https://www.cloudflare.com/products/turnstile/) key here and `npx wrangler secret put TURNSTILE_SECRET`, new people pass a short check that keeps programs out |

```sh
npx wrangler login
npm run deploy
```

## The API

Everything is under `/api/v1` and speaks JSON. Send the token from signing in as `Authorization: Bearer …`. Errors look like `{ "message": "That username is taken.", "field": "username" }`. The exact shapes are in [`src/types.ts`](src/types.ts).

| | |
|---|---|
| Accounts | `POST /auth/register`, `/auth/login`, `/auth/reset-password`, `/auth/change-password`, `/auth/recovery-code`, `/auth/logout`, `GET /auth/me`, `DELETE /auth/account` |
| People | `GET /users/recommended`, `/users/daily`, `/users/friends`, `/users/requests`, `/users/:id`, `PATCH /users/me`, `POST /users/:id/connect`, `/pass`, `/block`, `/gift` |
| Posts | `GET /posts/feed`, `POST /posts`, `/posts/:id/like`, `/comments`, `/save`, `/hide`, `/boost`, `POST /polls/:id/vote`, `/stories` |
| Circles and events | `GET /circles`, `/circles/:name/posts`, `/members`, `POST /circles/:name/join`, `GET /events`, `POST /events`, `/events/:id/join` |
| Messages | `GET /chats`, `POST /chats/:id/messages`, `/seen`, `/typing` |
| Moderation | `POST /reports`, `GET /admin/overview`, `PATCH /admin/settings`, `POST /admin/users/:id/warn`, `/suspend`, `/delete` |
| Live | `WS /api/v1/live`. Send `{ "token": "…" }` once, then listen |

## Safety

- The browser turns a password into a key with PBKDF2 (210,000 rounds) and sends only that. The server keeps a salted hash of the key, and hashes of session tokens and recovery codes.
- Signing up can ask for a Turnstile check. Every route checks who is asking. Sign-ups, wrong passwords, posts and messages have limits.
- Messages are not end-to-end encrypted. Whoever runs the server could read them.
- Deleting an account removes everything that person wrote. Accounts nobody uses for 60 days are removed too.

The 63 sample people are invented and marked as samples in the app.

## Licence

[MIT](LICENSE). The survey is not included. `data/model.json` holds averages only, no one's answers.
