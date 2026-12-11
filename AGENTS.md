# AGENTS.md — Antigravity Engineering Rules for OpenOutburst

Read `SPEC.md` for full game design and technical requirements, and `ROADMAP.md` for the phased build plan.

## Architecture & Workspace Layout

This is a strict TypeScript npm-workspaces monorepo:
- `packages/shared` — Zero-DOM, zero-Node-API shared code: wire protocol types, weapon/upgrade/zombie/boss data tables, seeded deterministic map generator, circle/AABB collision math, spatial hash grid, and balance constants.
- `packages/server` — Authoritative 30Hz Node.js + `ws` game server, room manager, Co-op & Battle Royale state machines, BR AI bot controller, Express static server + REST leaderboard API, and `better-sqlite3` persistence (`data/openoutburst.db`).
- `packages/client` — Vite + TypeScript + PixiJS v8 (WebGL) renderer, client-side movement prediction + remote entity interpolation, procedural sprite baking, procedural Web Audio SFX engine, and clean HTML/CSS HUD + Lobby overlay.

## Core Engineering Invariants

1. **Single Source of Truth (`packages/shared`):**
   - Never duplicate weapon stats, upgrade definitions, obstacle geometry, or collision math between client and server.
   - Map generation MUST be deterministic from a numeric `seed` so client visuals and server physics match 1:1.

2. **Server Authority & Netcode Hygiene:**
   - The server is authoritative for HP, damage, kills, XP, level-up offers, upgrade validation, supply drop capture, storm damage, and win/loss conditions.
   - Never trust client-reported damage or upgrade IDs without verifying the upgrade was actually offered in that player's active queue.
   - Keep snapshots lean: quantize positions (`Math.round`), send static map data once on `match_start`, and emit transient FX as tick `events[]`.

3. **60 FPS / 30 Hz Performance Discipline:**
   - Server simulation tick MUST stay well under `10ms` (budget `33ms`) with 12 players, 150 zombies, and 1,000 bullets. Always use the `SpatialHashGrid` for broad-phase queries — never `O(N*M)` nested loops over all bullets × all zombies.
   - In PixiJS, pool or reuse sprite/graphics objects for bullets, XP gems, particles, and damage numbers instead of allocating/destroying textures every frame. Cap decals (e.g., max 250 in a ring buffer).
   - Keep PixiJS WebGL world rendering cleanly separated from DOM overlays (HUD, lobby, upgrade cards, leaderboards).

4. **Bullet-Hell Readability & Game Feel:**
   - Player damage hitbox (`r = 12px`) MUST be smaller than visual sprite (`r = 18px`) for fair bullet weaving.
   - Maintain strict projectile color separation:
     - Own/ally bullets: cyan / amber / electric blue
     - Enemy PvP bullets (BR): neon crimson/magenta with white core
     - Zombie projectiles: toxic lime / necro violet with bright white core
   - All high-damage enemy attacks (Brute charge, Mortar impact, Boss beams/teleports, Supply Drop landing) MUST show clear ground telegraphs before dealing damage.

5. **Non-Blocking Multiplayer Upgrades:**
   - Leveling up NEVER pauses the match. Push 3 weighted cards to the player's server-side queue, send `upgrade_offer`, and resolve via `1`/`2`/`3` or click.

6. **Database & Deployment Safety:**
   - Use parameterized SQLite queries only (`better-sqlite3`, WAL mode).
   - Support `PORT` and `DB_PATH` environment variables (default `PORT=3000`, `DB_PATH=./data/openoutburst.db`).
   - In production (`NODE_ENV=production`), `packages/server` serves the built `packages/client/dist` static bundle on the same port as the WebSocket server so deployment is a single container.

## Standard Commands

Configure and maintain these exact scripts in the root `package.json`:

```bash
npm run dev          # Run server (tsx watch) + client (vite) concurrently
npm run build        # Build shared -> server -> client
npm run typecheck    # tsc --noEmit across all workspaces
npm test             # Run Vitest unit & simulation tests
npm run test:e2e     # Run Playwright smoke / multi-client tests
```

## Verification & Git Workflow

- **Before declaring any milestone complete:**
  1. Run `npm run typecheck` (must pass with 0 errors).
  2. Run `npm test` (all unit and simulation tests pass).
  3. Run `npm run build` (clean production bundle).
  4. Verify live behavior — start the dev server and inspect the running app in the browser (check visual rendering, controls, multiplayer sync, and zero console errors).
- **Commit cleanly after every green milestone** with a clear message (e.g., `feat: phase 1.2 - authoritative ws server and pixijs arena`).
- **Keep secrets out of git:** never commit `.env` files, API keys, or `*.db` files.
