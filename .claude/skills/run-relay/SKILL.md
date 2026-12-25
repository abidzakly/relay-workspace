---
name: run-relay
description: Run, start, launch or drive the Relay dashboard (server + web app) locally for testing, without touching the user's everyday Relay. Use when asked to run Relay, try a change in the real app, take a screenshot of a Relay page, call the dashboard API, send a fake GitLab webhook, or check what Jarvis says out loud.
---

Starts a second, throwaway Relay next to the user's own one and drives it with `.claude/skills/run-relay/driver.mjs`
(Node + Playwright on the installed Google Chrome, headless). All paths are relative to the repo root.

The user's everyday Relay usually runs in Docker on `:3000`/`:3001` with `./data`. The driver never uses those: its
server listens on `:3100` (dashboard) and `:3101` (webhooks), keeps its data in `./data-run` (gitignored, with its own
generated `MASTER_KEY`), and the web app on `:5173` proxies `/api` to `:3100`.

## Prerequisites

macOS with Google Chrome in `/Applications` (another path: `export CHROME_PATH=…`), Node 26, pnpm. Port `5173` must be
free: the dev server only accepts the web app from that port.

```bash
pnpm install --frozen-lockfile
```

## Run (agent path)

```bash
D=.claude/skills/run-relay/driver.mjs
node $D up                          # server + web; answers the first-run question and skips the feature tour
node $D status
node $D shot /settings data-run/settings.png   # screenshot a page (classic layout); then LOOK at the png
node $D api GET /api/repos          # any dashboard API call, CSRF header added: api PUT /api/voice/settings '{"glow":false}'
node $D down                        # stop both; data-run stays
node $D reset                       # stop and delete data-run: the next `up` is a fresh install
```

Logs: `data-run/.run/server.log`, `data-run/.run/web.log`.

### Webhooks (MR comments, notifications)

```bash
node $D seed-repo                   # repo "demo" with a fake GitLab token; saves its webhook secret
node $D note 7 "Please rename this" # a GitLab comment webhook on MR !7 → notification, toast, inbox row
```

Each `note` uses a fresh delivery id; the server drops a repeated one as a duplicate.

### Jarvis (voice assistant)

```bash
node $D jarvis-on                   # enabled + setup marked done, no recordings needed
node $D speech 7 31                 # two tabs, sends a comment webhook on MR !31, prints what each tab said after 7 s
```

`speech` prints the text each tab sent to the voice service (`/api/voice/speak/stream`) or to the browser voice, and
saves `data-run/speech.png`. Jarvis reports the comment by itself, and exactly one of the two tabs says it:
"budi commented on Demo App merge request 31." The other tab's list stays empty. The microphone is Chrome's fake device fed with silence, so Jarvis never hears speech: the
wake word and follow-up answers cannot be driven this way.

## Run (human path)

`pnpm dev` runs the same two servers on `:3000`/`:5173` with `./data`. That collides with the Docker Relay on `:3000`,
so use the driver instead.

## Test

```bash
pnpm typecheck && pnpm lint
(cd apps/server && npx vitest run)   # likewise apps/web, packages/shared
```

The suites have failures on `main` already (95 server, 1 web, 9 shared on 2026-12-26). Compare with `main` before
blaming a change.

## Gotchas

- **The web proxy is hard-wired to `:3000`** (`apps/web/vite.config.ts`), where the Docker Relay answers. The driver runs
  Vite with `vite.isolated.config.ts` from this folder, which points `/api` at `:3100`. A plain `pnpm --filter
@relay/web dev` would silently show the user's real data.
- **Only `:5173` is an allowed web origin** in dev (`devUiPort: 5173` in `apps/server/src/index.ts`; `bad_origin` in
  `docs/REFERENCE.md` otherwise). That is why the web port is not configurable.
- **The server refuses to start without `MASTER_KEY`.** The driver makes one in `data-run/.run/master.key`. Do not reuse
  the user's `.env` key: it would decrypt nothing in `data-run` anyway.
- **A fresh install covers every page with two modal layers:** "Do you release and build a mobile app?" and the feature
  tour, which appears a few seconds later. `up` (or `onboard`) answers Yes and marks every tour chapter skipped through
  `PUT /api/settings` and `PUT /api/showcase`, like the app does.
- **The default home is the 3D "Living Workspace":** a route opens only after a camera flight, so screenshots catch the
  world instead of the page. The driver seeds the browser's `core-ui` storage with `homeMode: 'classic'`; pass `--scene`
  to keep the world.
- **The webhook secret is never returned by the API.** `seed-repo` reads it from `data-run` with `webhookSecret.ts`
  (decrypts with the run's `MASTER_KEY`).
- **Chrome's default fake microphone beeps,** and Jarvis treats the beep as the user talking (it records and waits). The
  driver feeds it a silent WAV (`--use-file-for-fake-audio-capture`).
- **In headless Chrome every tab has focus,** so "the focused tab speaks" cannot be shown: either tab may be the one.

## Troubleshooting

| Symptom                                                       | Fix                                                                             |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `invalid MASTER_KEY … MASTER_KEY is not set` in `server.log`  | Start through `driver.mjs up`, not `npx tsx` by hand.                           |
| `POST /api/repos → 400 … cloneUrl … expected string`          | A repo needs `cloneUrl`; `seed-repo` sends one.                                 |
| `webhook → 200 {"ok":true,"duplicate":true}`, nothing happens | The delivery id was used before. `note` makes a new one each call.              |
| Screenshot shows the 3D world, not the page                   | It ran with `--scene`, or `core-ui` was already set in that profile.            |
| `Port 5173 is taken`                                          | Another `pnpm dev` is running. Stop it (the driver will not take another port). |
