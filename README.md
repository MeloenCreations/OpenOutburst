# OpenOutburst

> Top-down multiplayer roguelike bullet-hell zombie shooter featuring **Co-op High-Score** and **PvPvE Battle Royale** modes, built with TypeScript, PixiJS v8, WebSockets, and SQLite.

## Highlights

- **Two Game Modes, One Authoritative Engine:**
  - **Co-op High Score (1–12 players):** Escalating zombie waves, 8-second breathers, teammate revives, Mini-Bosses every 3rd wave, and Multi-Phase Bullet-Hell Bosses every 5th wave.
  - **Battle Royale PvPvE (2–12 combatants):** Optional server-side AI bots (`0–11`), 20-second PvP grace period, shrinking toxic storm ring, zombie escalation, and kill-bounty loot piñatas.
- **4 Starter Weapons + 4 Evolutions:**
  - **Pulse AR** → **Ricochet Minigun**
  - **Breacher Shotgun** → **Hellfire Dragon's Breath**
  - **Rail Lance** → **Storm-Chain Railgun**
  - **Cryo-Plasma Thrower** → **Bio-Nova Projector**
- **7 Zombie Archetypes & 3 Multi-Phase Bosses:**
  - Shambler, Sprinter, Juggernaut Brute, Acid Spitter, Bloater, Mortar Husk, and Necro-Lich.
  - **The Broodmother**, **Siege Behemoth**, and **Plague Archon**.
- **Non-Blocking Roguelike Upgrades:** Level-up drafts push 3 weighted cards to a live queue without pausing multiplayer matches (`1` / `2` / `3` or click).
- **Contested Supply Drops:** Telegraphed drop zones that grant weapon evolutions (at Lv 4+) or guaranteed Epic/Legendary upgrade rolls + healing.
- **Zero External Asset Dependencies:** Procedural Dark Biohazard Neon-Tactical sprites in PixiJS v8 (WebGL) and synthesized Web Audio API SFX.
- **Persistent SQLite Leaderboards:** Parameterized `better-sqlite3` (WAL mode) persistence for Co-op high scores and Battle Royale survivor stats.

## Architecture

OpenOutburst is structured as an npm-workspaces TypeScript monorepo:

```text
openoutburst/
├── packages/
│   ├── shared/   # Wire protocol, weapon/upgrade/zombie/boss tables, seeded map gen, collision math, spatial hash grid
│   ├── server/   # Authoritative 30Hz Node.js + ws server, Co-op & BR state machines, AI bots, Express API, SQLite
│   └── client/   # Vite + PixiJS v8 WebGL renderer, client prediction & interpolation, Web Audio synth, DOM HUD/Lobby
├── Dockerfile    # Multi-stage single-container production build
├── fly.toml      # Fly.io deployment config with /data volume mount
└── render.yaml   # Render Blueprint with persistent /data disk
```

In production (`NODE_ENV=production`), `packages/server` serves both the WebSocket endpoint (`/ws`), REST API (`/health`, `/api/leaderboard/coop`, `/api/leaderboard/br`), and the built `packages/client/dist` static bundle on a single port.

## Quick Start (Local Development)

### Prerequisites

- **Node.js 20+** (Node 22 LTS recommended) and **npm**
- C/C++ build tools if `better-sqlite3` needs to compile a native binary (`python3`, `make`, `g++`)

### Run Locally

```bash
npm install
npm run dev
```

Then open [http://localhost:5173](http://localhost:5173) in your browser. Vite proxies `/api`, `/health`, and `/ws` to the authoritative server on port `3000`.

## Standard Commands

| Command | Description |
|---|---|
| `npm run dev` | Build `@openoutburst/shared`, then watch/run `shared`, `server` (`tsx watch`), and `client` (`vite`) concurrently |
| `npm run build` | Compile `packages/shared`, compile `packages/server`, and bundle `packages/client` |
| `npm run typecheck` | Run `tsc --noEmit` across all three workspaces |
| `npm test` | Run Vitest unit and simulation tests |
| `npm run test:e2e` | Run Playwright smoke / multi-client tests |

## Controls

| Input | Action |
|---|---|
| `W A S D` / Arrow Keys | Move (8-directional) |
| `Mouse` + Hold `Left Click` | Aim & fire primary weapon |
| `Space` / `Shift` | Dash with brief invulnerability frames (i-frames) |
| `1` / `2` / `3` | Pick queued roguelike upgrade card (or click card) |
| `Tab` | Hold to view live scoreboard |
| `Esc` | Toggle audio / settings overlay |

## Production Deployment

### Docker

Build and run the self-contained production image with a persistent volume for SQLite:

```bash
docker build -t openoutburst .
docker run -d \
  --name openoutburst \
  -p 3000:3000 \
  -v openoutburst_data:/data \
  openoutburst
```

Verify health at `http://localhost:3000/health`.

### Fly.io (1-Command Deploy)

`fly.toml` is preconfigured for a single-machine deployment with a persistent `/data` volume (required for single-node SQLite leaderboard persistence and room state) and `/health` HTTP checks:

```bash
fly launch --no-deploy
fly volumes create openoutburst_data --size 1 --region iad
fly deploy
```

> **Note:** Keep `min_machines_running = 1` and a single Fly machine/volume attached so SQLite WAL writes and in-memory room codes stay on one instance.

### Render

`render.yaml` defines a Render Blueprint using the root `Dockerfile`, `healthCheckPath: /health`, and a 1 GB persistent disk mounted at `/data`:

1. Push this repository to GitHub/GitLab.
2. In the Render dashboard, select **New → Blueprint** and connect the repository.
3. Render provisions the `openoutburst` Docker web service with `NODE_ENV=production`, `DB_PATH=/data/openoutburst.db`, and the `/data` disk automatically.

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP and WebSocket (`/ws`) server port |
| `DB_PATH` | `./data/openoutburst.db` | SQLite database file path (`/data/openoutburst.db` in containers) |
| `NODE_ENV` | `development` | Set to `production` to serve `packages/client/dist` from the Express server |
