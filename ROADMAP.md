# OpenOutburst — 5-Day Claude Code Build Roadmap (Dec 11 – Dec 16)

This plan is structured to turn your **€100 expiring Claude API key** into a finished, deployed, genuinely fun multiplayer game before the credit expires on **December 16**.

---

## Pre-Flight Checklist (5 Minutes Before Day 1)

1. **Protect your billing:** In the Anthropic Console (`console.anthropic.com`), verify **Auto-Reload is OFF** and set a hard spend cap matching your €100 credit. Check the expiration timezone (usually midnight UTC).
2. **Initialize git in this folder:**
   ```bash
   cd /home/user/Documents/development/openoutburst
   git init
   git add SPEC.md CLAUDE.md ROADMAP.md .gitignore
   git commit -m "docs: add OpenOutburst spec, claude instructions, and 5-day roadmap"
   ```
3. **Launch Claude Code against your API key:**
   ```bash
   export ANTHROPIC_API_KEY="sk-ant-..."
   claude
   ```
   *(Make sure Claude Code is using your API key, not a personal subscription. Use your strongest available model—Opus or Sonnet with extended thinking—since credits expire on the 16th!)*
4. **Habit that saves hours & tokens:** Run `/clear` between milestones so each milestone starts with fresh context (Claude Code automatically reloads `CLAUDE.md` every session).

---

## Day 1 (Dec 11) — Monorepo, Authoritative Netcode & Playable Arena

### Milestone 1.1: Monorepo Scaffold, Shared Math & Procedural Map Generator
**Prompt for Claude Code:**
> Read `SPEC.md` and `CLAUDE.md`. Implement Milestone 1.1:
> 1. Set up the npm workspaces TypeScript monorepo (`packages/shared`, `packages/server`, `packages/client`) with root scripts (`dev`, `build`, `typecheck`, `test`) using Vite, PixiJS v8, `ws`, Express, `better-sqlite3`, `tsx`, and Vitest.
> 2. In `packages/shared`, implement:
>    - All typed WebSocket protocol messages (`ClientMessage`, `ServerMessage`)
>    - Base data tables for the 4 starter weapons (`Pulse AR`, `Breacher Shotgun`, `Rail Lance`, `Cryo-Plasma Thrower`)
>    - A `SpatialHashGrid` (`cellSize = 128`)
>    - Circle-circle and circle-AABB collision + resolution helpers
>    - Deterministic seeded procedural map generator (`3000×3000` arena with solid obstacles, ground hazards, and guaranteed spawn clearances)
> 3. Write Vitest unit tests in `packages/shared` verifying deterministic map generation, spawn clearance guarantees, spatial hash queries, and circle-AABB collisions.
> Run `npm run typecheck`, `npm test`, and `npm run build`, then commit when green.

### Milestone 1.2: Authoritative 30Hz Server, Lobby & Playable PixiJS Arena
**Prompt for Claude Code:**
> Read `SPEC.md` and `CLAUDE.md`. Implement Milestone 1.2:
> 1. In `packages/server`, build the Room Manager (5-char room codes, host controls for Mode/Difficulty/Bot count, `?room=CODE` support, starter weapon selection, ready state) and a fixed-30Hz authoritative simulation loop.
> 2. Implement player movement, i-frame Dash, solid obstacle collision, hazard slowdown/damage, and all 4 starter weapons firing real server-simulated projectiles (including Shotgun pellets, Rail Lance piercing, and Cryo slow).
> 3. In `packages/client`, build the Landing/Lobby DOM UI and the PixiJS v8 camera + arena renderer with:
>    - Smooth camera follow + world grid + obstacles + ground hazards
>    - Client-side movement prediction + sequence reconciliation for the local player
>    - Smooth entity interpolation for remote players and bullets
>    - Basic HUD (HP bar, dash cooldown indicator, room code copy button)
> 4. Add server unit tests for room lifecycle and projectile-obstacle collisions. Verify by running the app and confirming 2 browser tabs can join the same room and shoot smoothly at 60fps. Commit when green.

**End of Day 1 Checkpoint:** Two browser tabs join by room code, move, dash, and shoot all 4 starter weapons inside the procedural arena with zero lag or desync.

---

## Day 2 (Dec 12) — Zombie Bullet-Hell Roster, Bosses & Co-op Mode

### Milestone 2.1: 7 Zombie Archetypes, Wave Spawner & Co-op Revive Loop
**Prompt for Claude Code:**
> Read `SPEC.md` (Sections 6.1 and 8) and `CLAUDE.md`. Implement Milestone 2.1:
> 1. Implement all 7 zombie archetypes on the server using `packages/shared` data definitions: Shambler, Sprinter, Juggernaut Brute (telegraphed charge), Acid Spitter (3/5-way bile spreads), Bloater (radial bullet burst + toxic puddle on death), Mortar Husk (telegraphed ground artillery), and Necro-Lich (rotating bullet spirals + Shambler summon).
> 2. Implement enemy bullet-hell projectile simulation using the spatial hash grid, forgiving player hitbox (`r = 12px`), and clear bright-core toxic-green/violet projectile visuals in PixiJS.
> 3. Implement Co-op High-Score mode:
>    - Escalating wave spawner scaled by player count and Difficulty preset (`Normal`, `Hard`, `Nightmare`)
>    - 8-second wave breathers
>    - Team Score + Combo Multiplier
>    - Downed state (`20s` bleed-out, crawl, visual revive progress ring, 3s proximity revive), Spectator mode on bleed-out, wave-clear respawn, late-joiner next-wave spawn, and Full Team Wipe game-over screen.
> 4. Write Vitest tests covering Brute telegraphs, Bloater radial death bursts, Co-op downed/revive/team-wipe transitions, and score scaling. Run typecheck, tests, build, and commit.

### Milestone 2.2: 3 Multi-Phase Bullet-Hell Bosses
**Prompt for Claude Code:**
> Read `SPEC.md` (Section 8.2) and `CLAUDE.md`. Implement Milestone 2.2:
> 1. Implement Mini-Boss spawns (every 3rd wave) and the 3 Multi-Phase Bullet-Hell Bosses (every 5th wave): **The Broodmother**, **Siege Behemoth**, and **Plague Archon**, each with distinct telegraphed Phase 1 and Phase 2 (<50% HP) bullet-hell patterns.
> 2. Add top-center Boss Health Bar HUD with Boss name/phase indicator, clear ground telegraphs (charge lines, mortar rings, beam sweeps, teleport targets), and minimap boss markers.
> 3. Write simulation tests verifying Boss phase transitions and projectile pattern generation without exceeding tick budgets. Verify in-game, then commit.

**End of Day 2 Checkpoint:** Full Co-op mode is playable from Wave 1 through Boss waves with downed/revive mechanics and readable bullet-hell patterns.

---

## Day 3 (Dec 13) — Roguelike Upgrades, Evolutions, Auto-Drones & Supply Drops

### Milestone 3.1: XP Gems, Non-Blocking 1/2/3 Draft, Bullet-Hell Mods & Sub-Weapons
**Prompt for Claude Code:**
> Read `SPEC.md` (Section 7) and `CLAUDE.md`. Implement Milestone 3.1:
> 1. Implement zombie XP Gem drops with player magnetic pickup radius and XP curve leveling.
> 2. Build the server-authoritative **Non-Blocking Upgrade Queue**: on level-up, roll 3 weighted upgrade cards with rarities (Common/Rare/Epic/Legendary) and send `upgrade_offer` without pausing the match. Validate `pick_upgrade` server-side.
> 3. Implement all upgrade effects:
>    - Primary Weapon Tiers (Lv 1 → Lv 5)
>    - Stackable Bullet-Hell Modifiers: Multishot, Ricochet, Piercing, Explosive Rounds, Homing Guidance, Split-Shot, Overclocked Crits
>    - All 4 Auto-Firing Sub-Weapons (max 3 slots, Lv 1–4): Orbiting Sawblades, Auto-Turret Drone, Pulse Nova, Toxic Mortar Pod
>    - Survival/Utility upgrades: Stim Pack, Adrenaline Boots, Phase Thrusters, Graviton Magnet, Nano-Shield
> 4. Build the crisp bottom-center DOM Upgrade Card HUD with `1`/`2`/`3` hotkeys, click support, rarity styling, and `Queued: +N` badge.
> 5. Add unit tests for upgrade roll weighting, server validation, ricochet/split/homing projectile math, and sub-weapon firing. Verify in-game and commit.

### Milestone 3.2: Weapon Evolutions & Contested Supply Drops
**Prompt for Claude Code:**
> Read `SPEC.md` (Sections 7.1 and 7.4) and `CLAUDE.md`. Implement Milestone 3.2:
> 1. Implement all 4 **Weapon Evolutions**:
>    - Pulse AR → **Ricochet Minigun**
>    - Breacher Shotgun → **Hellfire Dragon's Breath**
>    - Rail Lance → **Storm-Chain Railgun** (with chain-lightning arcs rendered in PixiJS)
>    - Cryo-Plasma Thrower → **Bio-Nova Projector**
> 2. Implement periodic **Contested Supply Drops**: 8s telegraphed drop-pod landing beacon + minimap ping, 3s capture zone ring, granting Weapon Evolution (when primary Lv 4+) or a Legendary Upgrade Roll + Medkit burst.
> 3. Add a compact Active Build HUD bar showing weapon level/evolution, active sub-weapons, and key mod stacks.
> 4. Test Supply Drop capture & all 4 Evolutions thoroughly, run checks, and commit.

**End of Day 3 Checkpoint:** A complete, addictive roguelike progression loop where starter guns evolve into wild bullet-hell monsters.

---

## Day 4 (Dec 14) — Battle Royale PvPvE, AI Bots & Persistent Leaderboards

### Milestone 4.1: Battle Royale Mode (PvPvE + Shrinking Storm + Loot Piñatas)
**Prompt for Claude Code:**
> Read `SPEC.md` (Section 6.2) and `CLAUDE.md`. Implement Milestone 4.1:
> 1. Implement the **Battle Royale** game mode on the server and client:
>    - Even perimeter/mid-ring spawns + **20-second PvP Grace Period** with HUD countdown banner
>    - PvP damage enabled after grace period; enemy player projectiles clearly rendered in **neon crimson/magenta with white cores**
>    - 5-phase **Shrinking Toxic Storm Ring** toward a randomized safe center (rendered in-world and on the minimap) with escalating out-of-storm DPS and screen vignette
>    - Storm-phase-synced zombie escalation (Shamblers → Spitters/Bloaters → Brutes/Mortars/Necros → Final Ring Elites)
>    - **Kill-Bounty Loot Piñatas** on player elimination (massive XP fountain + Medkit + instant Upgrade Orb)
>    - Killfeed notifications, remaining survivors counter, Spectator camera on death, and Victory Royale / Placement summary screen
> 2. Write Vitest tests covering grace-period PvP blocking, storm shrink/DPS math, loot piñata drops, and last-man-standing victory detection. Verify with 2+ tabs and commit.

### Milestone 4.2: Battle Royale AI Bots & SQLite Persistent Leaderboards
**Prompt for Claude Code:**
> Read `SPEC.md` (Section 10) and `CLAUDE.md`. Implement Milestone 4.2:
> 1. Implement server-side **Battle Royale AI Bots** (host-configurable count 0–11): storm avoidance, XP/Supply Drop seeking, zombie kiting, bullet-dodge dashing, auto-upgrading, and PvP combat after the grace period.
> 2. Implement `better-sqlite3` persistence (`DB_PATH` env var, WAL mode) with `coop_scores` and `br_stats` tables, automatic submission on match end, and REST endpoints (`GET /health`, `GET /api/leaderboard/coop`, `GET /api/leaderboard/br`).
> 3. Wire up the Leaderboard modal in the Landing/Post-Match UI (Co-op High Scores filterable by difficulty + BR Top Survivors by Wins/Kills) and direct `?room=CODE` invite links.
> 4. Write tests for SQLite persistence/API endpoints and bot storm-seeking logic. Verify a solo human + 7 bots Battle Royale match end-to-end, then commit.

**End of Day 4 Checkpoint:** Both Co-op and Battle Royale are feature-complete, playable solo or with friends, with working AI bots and persistent SQLite leaderboards.

---

## Day 5 (Dec 15–16) — Visual Juice, Procedural Audio, Stress Testing & Deployment

### Milestone 5.1: Dark Biohazard Neon-Tactical Polish & Web Audio SFX
**Prompt for Claude Code:**
> Read `SPEC.md` (Section 9) and `CLAUDE.md`. Implement Milestone 5.1:
> 1. Upgrade PixiJS visuals to full **Dark Biohazard Neon-Tactical** quality:
>    - Pre-baked procedural textures for articulated survivors (rotating weapon barrels per starter/evolved gun), all 7 zombie silhouettes, and 3 Bosses
>    - Additive neon glow halos on projectiles, muzzle flashes, shell casing particles, fading ichor/scorch decal ring buffer (cap 250)
>    - Floating color-coded damage numbers (normal, crit, burn, PvP, heal), hit-flash, micro screen-shake, dash neon afterimages
>    - Crisp top-right Minimap (obstacles, storm rings, teammates, downed pings, Supply Drops, Bosses) and off-screen edge arrows for key objectives
> 2. Implement the procedural **Web Audio API `AudioEngine`** with pitch-varied SFX for all weapons, zombie hits/pops, Bloater explosions, dash, level-up chime, Supply Drop horn, Boss siren, PvP grace end, and revive chime + volume/mute settings persisted in `localStorage`.
> 3. Run typecheck, tests, build, inspect visually in the browser, and commit.

### Milestone 5.2: Stress Testing, Playwright E2E, Balance Pass & Docker/Fly.io Deploy
**Prompt for Claude Code:**
> Read `SPEC.md` and `CLAUDE.md`. Implement Milestone 5.2:
> 1. Write a headless **Server Stress Benchmark** (`packages/server`) simulating 12 active clients + 150 zombies + 800 projectiles for 300 ticks and assert average tick time `< 12ms` with zero crashes.
> 2. Write **Playwright E2E tests** (`npm run test:e2e`) verifying:
>    - Landing → Create Co-op Room → Start → Move/Shoot/Level-up with zero console errors
>    - Two concurrent browser contexts joining via `?room=CODE` and seeing synchronized movement
>    - Battle Royale with AI Bots starting, grace countdown running, and leaderboard API responding
> 3. Do a full **Balance & Bug Review Pass** across weapon DPS, evolution power spikes, zombie wave scaling, BR storm timing, and UI polish.
> 4. Create production `Dockerfile` (multi-stage build serving `packages/client/dist` from `packages/server` on `PORT`), `fly.toml` (with persistent `/data` SQLite volume), and update `README.md` with local dev and 1-command deploy instructions for Fly.io and Render.
> Run all checks (`typecheck`, `test`, `build`, `test:e2e`, `docker build`) and commit.

---

## Spending Leftover Credits Wisely (Dec 15–16)

If you finish Milestone 5.2 with remaining €100 credit before midnight UTC on the 16th, high-leverage bonus passes include:
- **Playtest & Tune:** Play 3–4 rounds of both modes yourself, jot down every annoyance (e.g., "Shotgun feels weak on Wave 4", "Mortar telegraph too short", "Minimap icons too small"), and hand the list to Claude Code for rapid tuning passes.
- **Extra Content:** Add a 5th starter weapon (e.g., *Sawblade Launcher* or *Arc SMG*), 2 more sub-weapons, or an optional *Co-op Endless Mode* mutator.
- **Security & Code Audit:** Ask Claude Code to audit all WebSocket input validation, rate limiting (protect against packet floods), XSS sanitization on nicknames, and memory leaks on room teardown.
