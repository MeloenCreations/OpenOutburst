# OpenOutburst

> A fast-paced, browser-based **top-down multiplayer roguelike bullet-hell zombie shooter** with **Co-op High-Score** and **PvPvE Battle Royale** modes — built with TypeScript, PixiJS v8 (WebGL), WebSockets, and SQLite.

Zero downloads, zero accounts, zero external asset packs. Spin up a room, share a 5-character invite link (`?room=CODE`), pick a starter weapon, weave through neon bullet curtains, evolve your build mid-combat, and fight for the top of the persistent leaderboards.

---

## What the Game Is

OpenOutburst blends **Vampire Survivors–style roguelike buildcrafting**, **twin-stick bullet-hell dodging**, and **instant drop-in multiplayer** across two distinct modes powered by a single authoritative engine:

### Game Modes
- **Co-op High-Score (1–12 players):**
  - Survive escalating zombie waves separated by **8-second breathers** (which magnetically pull remaining XP gems across the arena).
  - **Team Revives:** Falling to `0 HP` puts you into a 20-second *Downed* crawl state; teammates can stand inside your revive ring for 3 seconds to bring you back with a brief shield.
  - **Mini-Bosses** spawn every 3rd wave, and **Multi-Phase Bullet-Hell Bosses** arrive every 5th wave (scaling with squad size and chosen difficulty: *Normal*, *Hard*, or *Nightmare*).
  - Late-joining friends can hop straight into an active Co-op match between waves.
- **Battle Royale PvPvE (2–12 combatants):**
  - Drop solo against **0–11 server-side AI bots** (`[BOT] Viper`, `[BOT] Rook`, etc.) or battle friends across a **3000×3000** arena.
  - Starts with a **20-second PvP Grace Period** so everyone can farm early zombie XP and pick upgrades before PvP goes live.
  - A **5-phase Shrinking Toxic Storm** forces combatants inward while zombies escalate from Shamblers to Spitters, Brutes, Necro-Liches, and final-ring elites.
  - Eliminating a rival triggers a **Kill-Bounty Loot Piñata** (XP fountain + Medkit + instant Upgrade Orb). Last survivor standing claims Victory Royale.

### Arsenal & Weapon Evolutions
Choose one of 4 starter weapons in the lobby, level it to **Lv 4+**, and capture a **Contested Supply Drop** to unlock its bullet-hell evolution:

| Starter Weapon | Playstyle | Supply Drop Evolution |
|---|---|---|
| **Pulse AR** | Balanced rapid-fire rifle | **Ricochet Minigun** — blazing fire rate with wall-bouncing rounds |
| **Breacher Shotgun** | Heavy close-range pellet blast | **Hellfire Dragon's Breath** — wide incendiary fan leaving fiery burn pools |
| **Rail Lance** | High-velocity piercing beam | **Storm-Chain Railgun** — massive pierce + 4-target chain-lightning arcs |
| **Cryo-Plasma Thrower** | Crowd-slowing plasma stream | **Bio-Nova Projector** — dense cryo orbs that detonate into 6-shard frost rings |

### Non-Blocking Roguelike Buildcrafting
Leveling up **never pauses** a live multiplayer match. Each level pushes 3 weighted upgrade cards to your live bottom-center dock — tap `1`, `2`, or `3` (or click) while dodging:
- **Weapon Modifiers:** Multishot, Ricochet, Piercing, Explosive Rounds, Homing Guidance, Split-Shot, and Overclocked Crits.
- **Auto-Firing Sub-Weapons (up to 3 slots, Lv 1–4):** Orbiting Sawblades, Auto-Turret Drone, Pulse Nova, and Toxic Mortar Pod.
- **Survival & Utility:** Stim Pack, Adrenaline Boots, Phase Thrusters, Graviton Magnet, and regenerating Nano-Shield.

### Zombie Roster & Multi-Phase Bosses
- **7 Zombie Archetypes:** *Shambler* (swarm fodder), *Sprinter* (velocity-flanking rusher), *Juggernaut Brute* (telegraphed bull-charge tank), *Acid Spitter* (ranged lime bullet fans), *Bloater* (explodes into radial bullet ring + toxic puddle), *Mortar Husk* (telegraphed artillery strikes), and *Necro-Lich* (rotating violet bullet spirals + minion summons).
- **3 Multi-Phase Bosses** (enter enraged Phase 2 below 50% HP):
  1. **The Broodmother** — counter-rotating acid spirals, Bloater spawns, and sweeping fans.
  2. **Siege Behemoth** — triple-telegraphed arena charges, shockwave bullet rings, and mortar barrages.
  3. **Plague Archon** — telegraphed blink teleports, geometric concentric rings with safe gaps, and twin sweeping plasma beams.

---

## How It Works

### Monorepo Architecture

OpenOutburst is a strict TypeScript npm-workspaces monorepo with a single source of truth for gameplay rules and math:

```text
openoutburst/
├── packages/
│   ├── shared/        # Zero-DOM / zero-Node shared engine: wire protocol, weapon/upgrade/zombie/boss tables,
│   │                  # seeded Mulberry32 map generator, circle/AABB collisions, spatial hash grid, player movement
│   ├── server/        # Authoritative 30Hz Node.js + ws simulation, RoomManager, Co-op & BR controllers,
│   │                  # AI bot steering, WS rate limiter, Express REST API, better-sqlite3 persistence
│   └── client/        # Vite + PixiJS v8 WebGL renderer, pre-baked procedural SpriteAtlas, client prediction
│                      # & interpolation, procedural Web Audio API synthesizer, HTML/CSS HUD & overlays
├── e2e/               # Playwright end-to-end smoke & multi-client tests
├── Dockerfile         # Multi-stage single-container production build
├── fly.toml           # Fly.io deployment config with /data SQLite volume mount
└── render.yaml        # Render Blueprint with persistent /data disk
```

### Key Technical Systems

1. **Authoritative 30Hz Server & Responsive Netcode:**
   - The server simulates all combat, HP, damage, XP, upgrade validation, supply drops, storm DPS, and AI bots at a fixed **30Hz (`FIXED_DT = 1/30s`)** tick.
   - Clients run **client-side movement prediction** using the exact same `stepPlayerMovement()` function from `@openoutburst/shared` and smoothly reconcile against authoritative server snapshots, while remote players and zombies are rendered through an **80ms interpolation buffer**.
   - Static arena geometry is generated deterministically from a numeric `seed` (`Mulberry32` PRNG) so client visuals and server physics match 1:1 without streaming map geometry every tick.
   - Every WebSocket connection is guarded by a `16KB` `maxPayload` cap, strict numeric/schema validation, XSS nickname sanitization, and a per-socket token-bucket rate limiter.

2. **Spatial-Hashed Performance:**
   - Broad-phase queries for players, zombies, obstacles, XP gems, pickups, and bot bullet-dodging all use a `128px`-cell `SpatialHashGrid` — avoiding `O(N × M)` loops.
   - The headless stress benchmark (`12 combatants + 150+ zombies + 800+ projectiles` over 300 ticks) averages **~2.5ms per tick** against the `33.3ms` budget.

3. **Bullet-Hell Readability & Zero-Asset Visuals/Audio:**
   - **Forgiving Hitbox:** The player's damage hitbox (`r = 12px`, visible as a subtle core indicator) is intentionally smaller than the `18px` visual sprite for fair bullet weaving.
   - **Strict Color Separation:** Own/ally projectiles are cyan/amber/electric blue; enemy PvP bullets in Battle Royale are neon crimson (`#ff2a6d`) with white cores; zombie projectiles are toxic lime (`#4ade80`) and necro violet (`#c084fc`) with bright white cores. Heavy attacks always show ground telegraphs before dealing damage.
   - **Procedural Sprites & Pooling:** `SpriteAtlas` bakes high-DPI Canvas2D textures into PixiJS v8 GPU textures once at startup. Bullets, XP orbs, shell casings, damage numbers, sparks, and a **250-cap fading decal ring buffer** are pre-allocated and pooled to avoid per-frame GC stalls.
   - **Procedural Web Audio:** `AudioEngine` synthesizes pitch-jittered gunshots for all 8 weapons, hits, crits, explosions, sirens, and UI chimes directly via Web Audio API oscillators and noise buffers (with volume/mute persisted in `localStorage`).

4. **SQLite Persistence & Production Serving:**
   - Match results persist automatically to SQLite (`better-sqlite3` in WAL mode, parameterized queries only) across `coop_scores` and `br_stats` tables.
   - HTTP endpoints: `GET /health`, `GET /api/leaderboard/coop?difficulty=all&limit=25`, `GET /api/leaderboard/br?limit=25`.
   - In production (`NODE_ENV=production`), `packages/server` serves the built `packages/client/dist` SPA, REST API, and `/ws` WebSocket endpoint on a single port.

---

## How to Set It Up

### Prerequisites
- **Node.js 20+** (Node 22 LTS recommended) and **npm**
- Native build tools (`python3`, `make`, `g++`) if `better-sqlite3` compiles from source on your platform

### 1. Clone & Install

```bash
git clone <your-repo-url> openoutburst
cd openoutburst
npm install
```

### 2. Start Local Development

```bash
npm run dev
```

This builds `@openoutburst/shared` once and runs three watched processes concurrently:
- **Shared library** (`tsc -w`)
- **Game server** (`tsx watch` on `http://localhost:3000` and `ws://localhost:3000/ws`)
- **Client dev server** (Vite on `http://localhost:5173`, proxying `/ws`, `/api`, and `/health` to port `3000`)

Open **[http://localhost:5173](http://localhost:5173)** in your browser:
- **Solo play:** Click **Create Room** (Co-op solo, or switch to **Battle Royale** which defaults to 7 AI bots) and hit **Start Match**.
- **Local multiplayer test:** Click **Copy Invite Link** in the lobby and open that `http://localhost:5173/?room=CODE` URL in a second browser tab or window.

### 3. Play 100% Offline (Airplane Mode)

OpenOutburst has **zero external runtime dependencies** — no CDNs, no Google Fonts, no external JS/CSS/image/audio files. Everything is bundled locally, sprites are procedurally baked to WebGL, sound effects are synthesized via Web Audio API, and a strict `Content-Security-Policy` (`default-src 'self'`) enforces offline-only assets.

Before boarding (while online), install and build once:

```bash
npm install
npm run build
```

On the plane (with Wi-Fi completely off):

```bash
npm start
```

Then open **[http://localhost:3000](http://localhost:3000)** in your browser. You can play solo Co-op, Battle Royale against up to 11 local AI bots, or even local LAN play on the same Wi-Fi hotspot — with persistent SQLite leaderboards saved locally in `./data/openoutburst.db`.

### 4. Build, Test & Verify

| Command | What It Does |
|---|---|
| `npm run dev` | Run `shared`, `server`, and `client` in watched dev mode |
| `npm start` | Run the prebuilt single-process production server on `http://localhost:3000` (100% offline) |
| `npm run build` | Production build (`shared` → `server` → `client`) |
| `npm run typecheck` | Strict `tsc --noEmit` across all three packages |
| `npm test` | Run all Vitest unit, simulation, rate-limiter, SQLite, and 300-tick stress tests |
| `npm run test:e2e` | Run Playwright E2E tests (enforcing zero external network requests and zero console errors) |

> **First-time Playwright setup:** Before running `npm run test:e2e` on a fresh machine, build the project and download Playwright's headless Chromium browser once:
> ```bash
> npm run build
> npx playwright install chromium
> npm run test:e2e
> ```

---

## Controls

| Input | Action |
|---|---|
| `W A S D` / Arrow Keys | 8-directional movement |
| `Mouse` + Hold `Left Click` | Aim & fire primary weapon |
| `Space` / `Shift` | Tactical dash with brief invulnerability frames (i-frames) |
| `1` / `2` / `3` | Pick queued roguelike upgrade card (or click the card) |
| `Tab` | Hold to inspect live match scoreboard |
| `Esc` | Toggle non-pausing audio & controls overlay |

---

## Production Deployment

### Docker (Single Container)

Build and run the self-contained multi-stage image with a persistent volume for the SQLite leaderboard database:

```bash
docker build -t openoutburst .
docker run -d \
  --name openoutburst \
  -p 3000:3000 \
  -v openoutburst_data:/data \
  openoutburst
```

Open `http://localhost:3000` (and check health at `http://localhost:3000/health`).

### Fly.io (1-Command Deploy)

[fly.toml](fly.toml) is preconfigured for a single-machine deployment with a persistent `/data` SQLite volume and `/health` HTTP checks:

```bash
fly launch --no-deploy
fly volumes create openoutburst_data --size 1 --region iad
fly deploy
```

> Keep `min_machines_running = 1` with a single Fly machine/volume attached so SQLite WAL writes and in-memory rooms remain on one node.

### Render

[render.yaml](render.yaml) provides a ready-to-use Render Blueprint (Docker runtime, `/health` check, and a 1 GB persistent disk at `/data`):

1. Push the repository to GitHub or GitLab.
2. In the Render dashboard, choose **New → Blueprint** and select the repo.
3. Render automatically builds the `Dockerfile` and mounts `/data` with `NODE_ENV=production` and `DB_PATH=/data/openoutburst.db`.

### Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP + WebSocket (`/ws`) listening port |
| `DB_PATH` | `./data/openoutburst.db` | SQLite database file path (`/data/openoutburst.db` in containers) |
| `NODE_ENV` | `development` | Set to `production` to serve `packages/client/dist` directly from Express |
