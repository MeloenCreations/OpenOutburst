# OpenOutburst — Product & Technical Specification

> A web-based top-down multiplayer roguelike bullet-hell zombie shooter featuring **Co-op High-Score** and **PvPvE Battle Royale** modes.

---

## 1. Vision & Core Pillars

- **Instant Multiplayer Access:** Share a 5-character room code (or invite URL `?room=XXXXX`), pick a nickname and starter weapon, and jump into a 2–12 player match in seconds—no login walls. Solo play is supported out of the box (Co-op solo or Battle Royale with AI bots).
- **Hybrid Skill + Bullet-Hell Combat:** Manual twin-stick aiming (WASD + Mouse) and an i-frame Dash keep PvP and boss dodging skill-expressive, while stackable roguelike weapon evolutions, bullet-hell modifiers, and auto-firing sub-weapons/drones escalate every run into glorious screen-filling chaos.
- **Two Distinct Modes on One Unified Engine:**
  1. **Co-op High Score:** Work together against escalating waves and multi-phase bullet-hell bosses to set a persistent team high score.
  2. **Battle Royale (PvPvE):** Last survivor standing inside a shrinking toxic storm ring while zombies intensify and eliminated rivals explode into bounty loot piñatas.
- **Snappy 5–10 Minute Sessions:** Fast leveling, aggressive escalation, and quick rematches.
- **Zero External Asset Dependencies:** Procedural Dark Biohazard Neon-Tactical visuals rendered in PixiJS (WebGL) and synthesized Web Audio SFX allow rapid iteration and zero broken assets.

---

## 2. Architecture & Tech Stack

### 2.1 Monorepo Layout

```text
openoutburst/
├── package.json              # npm workspaces root
├── tsconfig.base.json        # Strict shared TS compiler options
├── Dockerfile                # Single-container production build (Fly.io / Render)
├── fly.toml                  # Optional Fly.io config with SQLite volume mount
├── SPEC.md                   # This specification
├── AGENTS.md                 # Antigravity workspace rules & invariants
├── ROADMAP.md                # Phased Antigravity build plan
└── packages/
    ├── shared/               # Pure TS: types, protocol, weapon/zombie/upgrade tables, math, map gen
    ├── server/               # Node.js + TS + ws + Express + better-sqlite3 authoritative server
    └── client/               # Vite + TS + PixiJS v8 (WebGL) + Web Audio + DOM HUD/Lobby overlay
```

### 2.2 Technology Choices

| Layer | Technology | Rationale |
|---|---|---|
| Language | TypeScript (strict mode) | Single language across client, server, and shared simulation |
| Client Renderer | **PixiJS v8** (WebGL) + Vite | Smooth 60fps with 1,000+ glowing projectiles, additive blend, bloom/glow filters, particle bursts |
| Client UI / HUD | Lightweight HTML/CSS + TS DOM overlay | Crisp menus, lobby, leaderboard, and non-blocking `1/2/3` upgrade cards without fighting WebGL text layout |
| Audio | Native **Web Audio API** procedural synth | Zero audio file downloads, responsive pitch-varied gunshots, pops, chimes, and sirens |
| Multiplayer Server | **Node.js + `ws`** + minimal HTTP server | Authoritative 30Hz simulation, serves built Vite static bundle in production |
| Persistence | **`better-sqlite3`** (WAL mode) | Zero-ops persistent leaderboard stored on a mounted volume (`data/openoutburst.db`) |
| Testing | **Vitest** (shared + server logic) + **Playwright** (multi-tab browser smoke tests) | Fast automated feedback loops for netcode, collisions, and UI |

---

## 3. Networking & Simulation Design

### 3.1 Server-Authoritative Loop
- **Simulation Tick Rate:** Fixed **30 Hz** (`FIXED_DT = 1 / 30`s) per active room.
- **Snapshot Broadcast:** 20–30 Hz compact state snapshots sent over WebSocket (`ws`).
- **Room Capacity:** 1–12 human players per room (+ optional AI bots in Battle Royale up to 12 total combatants).
- **Spatial Hash Grid (`packages/shared`):** Cell size `128px` across the `3000×3000` arena so bullet-vs-zombie, bullet-vs-player, bullet-vs-obstacle, and XP-magnet queries stay well under `5ms/tick` even with 150 zombies and 1,000 active bullets.

### 3.2 Client Responsiveness (60 FPS)
- **Client-Side Prediction & Reconciliation:** Local player movement and dash are predicted immediately on input; each input packet carries a monotonically increasing `seq` number. When server snapshots arrive with `lastProcessedSeq`, the client reconciles smoothly (snapping only if error exceeds threshold, otherwise lerping).
- **Entity Interpolation:** Remote players, zombies, and projectiles interpolate smoothly between the two most recent snapshots (~80–100ms interpolation delay).
- **Client Visual Feedback:** Muzzle flashes, shell casings, hit-sparks, and audio fire immediately on local shot input; server confirms actual damage numbers and kills.
- **Bandwidth Hygiene:** Quantize coordinates to integers (`Math.round`), send compact projectile/zombie tuples or delta updates, and emit one-shot event arrays (`hit`, `kill`, `explosion`, `levelUp`, `supplyDrop`, `revive`, `bossTelegraph`) per tick rather than re-sending transient FX state.

### 3.3 Protocol Messages (Typed Discriminated Unions in `packages/shared`)

**Client → Server:**
- `create_room { nickname, mode, difficulty, botCount, weaponId }`
- `join_room { roomCode, nickname, weaponId }`
- `lobby_update { weaponId?, ready?, mode?, difficulty?, botCount? }` (host-only for room settings)
- `start_match` (host-only)
- `input { seq, moveX, moveY, aimAngle, firing, dashPressed }`
- `pick_upgrade { optionIndex: 0 | 1 | 2 }`
- `rematch` (host-only, returns room to lobby or restarts)
- `ping { t }`

**Server → Client:**
- `room_state { roomCode, hostId, phase, settings, players[] }`
- `match_start { seed, mode, difficulty, worldSize, obstacles[], hazards[], localPlayerId }`
- `snapshot { tick, serverTime, lastSeq, storm?, wave?, score?, players[], zombies[], bullets[], xpOrbs[], pickups[], supplyDrops[], events[] }`
- `upgrade_offer { queueCount, choices: [UpgradeCard, UpgradeCard, UpgradeCard] }`
- `match_over { mode, victory, winnerId?, summary, leaderboardUpdated }`
- `pong { t, serverTime }`
- `error { code, message }`

---

## 4. Arena & Procedural Map Generation

- **Dimensions:** `3000 × 3000 px` scrolling top-down arena with hard perimeter walls.
- **Deterministic Seeded Generation:** Server picks a `seed` per match and sends it in `match_start`; both server and client run the exact same generator from `packages/shared` to build identical obstacles and ground hazards.
- **Obstacle Types (Solid — block movement & projectiles unless projectile has Piercing/Over-wall mortar):**
  - **Concrete Pillars** (circular/square cover)
  - **Wrecked Cars** (rectangular cover, horizontal/vertical)
  - **Tactical Barricades** (L-shaped or straight sandbag/steel walls)
- **Ground Hazards (Walkable — apply status effects):**
  - **Toxic Puddles** (glowing green pools: light DoT to players, zombies immune)
  - **Bio-Sludge / Mud** (35% movement slow unless dashing)
- **Clearance Rules:**
  - Keep a clear spawn hub in the center (for Co-op) and evenly spaced perimeter/mid-ring spawn points with guaranteed `>= 180px` obstacle clearance (for BR).
  - Enforce minimum `140px` gap between adjacent solid obstacles so players and Bosses never get wedged.

---

## 5. Controls & Player Mechanics

- **Move:** `W A S D` or Arrow Keys (8-directional normalized vector).
- **Aim & Primary Fire:** Mouse cursor world-space aim + Hold Left Click.
- **Dash (Dodge Roll):** `Space` or `Shift` — short burst of high speed (`0.22s`), grants **invulnerability frames (i-frames)** to pass through bullet curtains and hazards, `2.2s` base cooldown (reducible via upgrades), leaves neon afterimage trail.
- **Upgrade Pick:** `1`, `2`, `3` hotkeys (or click HUD cards) — completely non-blocking during live combat.
- **Scoreboard / Pause Menu:** Hold `Tab` for live stats; `Esc` toggles audio/settings overlay (does not pause multiplayer match).
- **Forgiving Bullet-Hell Hitbox:** Visual survivor radius `18px`; actual damage hitbox radius `12px` so weaving through dense enemy bullet patterns feels fair and crisp.

---

## 6. Game Modes

### 6.1 Mode A: Co-op High Score
- **Players:** 1–12 players (solo playable; enemy count & boss HP scale with player count: e.g., `scale = 1 + 0.45 * (players - 1)`).
- **Friendly Fire:** Disabled (teammate bullets pass through allies harmlessly).
- **Wave Loop:**
  - Discrete escalating waves (`Wave 1, 2, 3...`), target pacing ~30–45s per standard wave so teams reach Wave 10+ inside 6–10 minutes.
  - **Mini-Boss** every 3rd wave; **Multi-Phase Bullet-Hell Boss** every 5th wave.
  - **8-second Breather** between waves: remaining XP magnetizes across the map, dead spectators respawn at 75% HP near alive teammates, downed players auto-revive.
- **Death & Revive Rules:**
  - Hitting `0 HP` puts a player in **Downed** state (`20s` bleed-out timer, slow crawl speed, cannot shoot, pulsing distress beacon on HUD/minimap).
  - Any alive teammate standing within `75px` for **3.0 seconds** revives them at `50% HP` + `1.5s` brief shield.
  - If bleed-out hits `0`, the player becomes a **Spectator** (follows alive teammates) until the current wave is cleared.
  - **Full Team Wipe** (all players Downed or Spectating simultaneously) ends the run and submits the score to the Co-op Leaderboard.
- **Late Joiners:** Join as Spectator and spawn at the start of the next wave (starting at average team level minus 1).
- **Scoring:**
  - Zombie kill base points × active **Team Combo Multiplier** (builds on sustained kills, decays after 4s without kills).
  - Wave clear bonus (`wave * 500`), Boss kill bonus (`wave * 1500`), Revive bonus (`+250`), No-Down Wave bonus (`+500`).

### 6.2 Mode B: Battle Royale (PvPvE)
- **Combatants:** 2–12 total (humans + optional host-configured AI Bots so even 1 human can play full BR matches).
- **Spawn:** Combatants spawn evenly around an outer ring with clear sightlines and immediate nearby starter zombies.
- **20-Second PvP Grace Period:** Prominent countdown banner at match start. Players can kill zombies, loot XP, and pick early upgrades, while PvP damage is blocked until the timer hits `0`.
- **PvP Readability:** Enemy player projectiles render with a **distinct crimson/magenta core & trail** so players immediately distinguish PvP fire from green/purple zombie projectiles and cyan/amber ally/own fire.
- **Shrinking Toxic Storm Ring:**
  - 4–5 progressive shrink phases over ~5–7 minutes closing toward a randomized interior safe point.
  - Current storm border (solid toxic neon ring) and next safe circle (dashed white ring) visible both in-world and on the minimap.
  - Standing outside the storm deals escalating DPS (`5 → 10 → 18 → 30 HP/s`) plus toxic vignette overlay.
- **Zombie Escalation (Synced to Storm Phases):**
  - Phase 1: Shamblers & Sprinters
  - Phase 2: Acid Spitters & Bloaters join
  - Phase 3: Juggernaut Brutes, Mortar Husks & Necro-Liches join
  - Final Ring: High-intensity Elite swarm (optional roaming Mini-Boss near center) to prevent passive camping.
- **Kill-Bounty Loot Piñatas:** Eliminating a rival player/bot causes them to burst into:
  - High-value XP fountain (scaled to victim's level)
  - Instant Medkit pickup (`+45% Max HP`)
  - Instant Upgrade Orb (grants +1 immediate queued level-up card)
- **Win Condition:** Last survivor alive wins (`VICTORY ROYALE`), stats recorded to the BR Leaderboard. Eliminated players spectate until match end. Late joiners spectate until next match.

---

## 7. Weapons, Evolutions & Roguelike Upgrade System

### 7.1 Four Lobby Starter Weapons (Lv 1 → Lv 5 + Evolution)

| Starter Weapon | Playstyle | Base Profile | **Evolution** (at Lv 4+ via Supply Drop or Lv 5 card) |
|---|---|---|---|
| **Pulse AR** | Balanced rapid-fire rifle | Fast accurate cyan bolts, steady DPS | **Ricochet Minigun** — dual-barrel hyper-fire plasma stream with +2 wall bounces |
| **Breacher Shotgun** | Close-range burst spread | 6-pellet amber cone, strong knockback | **Hellfire Dragon's Breath** — 10-pellet wide incendiary fan applying burning DoT pools |
| **Rail Lance** | High-velocity precision pierce | High-damage piercing electric beam, slower ROF | **Storm-Chain Railgun** — massive piercing lance that arcs chain-lightning to 4 nearby enemies |
| **Cryo-Plasma Thrower** | Area control & crowd slow | Short-mid plasma stream + 25% slow | **Bio-Nova Projector** — dense cryo-plasma orbs that slow and detonate into mini bullet rings on hit |

### 7.2 Real-Time Non-Blocking Level-Up Draft
- Zombies drop glowing XP Gems that magnetize to nearby players (`pickupRadius` upgradeable).
- Reaching next XP threshold pushes an upgrade offer onto the player's **Upgrade Queue** (never pauses the match).
- Bottom-center HUD slides up **3 weighted Upgrade Cards** labeled `[1]`, `[2]`, `[3]` with rarity border (Common / Rare / Epic / Legendary) and clear icons + concise stat delta (e.g., `+1 Multishot`, `+25% Fire Rate`).
- If the player levels up again while deciding, a `Queued: +N` badge increments and the next 3 cards appear right after picking.

### 7.3 Upgrade Pool Categories
1. **Primary Weapon Tier (+1 Lv, up to Lv 5):** Boosts base weapon damage, fire rate, projectile speed, and weapon-specific traits.
2. **Bullet-Hell Modifiers (Stackable):**
   - *Multishot:* `+1` extra projectile per shot in a tight fan (slight damage scaling per extra shot to keep balance sane)
   - *Ricochet:* Projectiles bounce off solid walls (`+1` bounce per stack)
   - *Piercing:* Projectiles pierce through `+1` additional enemy
   - *Explosive Rounds:* Hits trigger an AoE blast dealing `35%` splash damage
   - *Homing Guidance:* Gentle angular steering toward nearest valid target
   - *Split-Shot:* On first impact, splits into 2 mini-shards at ±35°
   - *Overclocked Crits:* `+15%` crit chance & `+40%` crit multiplier
3. **Auto-Firing Sub-Weapons (Max 3 slots per player, Lv 1–4 each):**
   - *Orbiting Sawblades:* Spinning neon blades circling the player, shredding melee swarms
   - *Auto-Turret Drone:* Floating companion drone that auto-aims bursts at the closest enemy
   - *Pulse Nova:* Periodic expanding electric ring around the player dealing AoE damage + knocking back bullets/zombies
   - *Toxic Mortar Pod:* Periodically fires lobbed acid shells at dense enemy clusters
4. **Survival & Utility:**
   - *Stim Pack:* `+25` Max HP & heal `35%`
   - *Adrenaline Boots:* `+12%` Move Speed
   - *Phase Thrusters:* `-20%` Dash Cooldown & `+15%` Dash Distance
   - *Graviton Magnet:* `+45%` XP Pickup Radius
   - *Nano-Shield:* Regenerating `20 HP` overshield after `5s` without taking damage

### 7.4 Contested Supply Drops
- Every ~60–75 seconds (both modes), a **Supply Drop** is telegraphed on the map and minimap with an 8-second countdown ring and drop-pod siren.
- Once landed, any player standing inside the capture ring for **3.0 seconds** claims it (contested if enemy BR players are inside).
- **Reward:** Instant **Weapon Evolution** (if primary weapon is Lv 4+ and not yet evolved), OR a **Legendary Upgrade Choice** (guaranteed Epic/Legendary 3-card roll) + full Medkit burst.

---

## 8. Zombie Roster & Bullet-Hell Bosses

### 8.1 Seven Zombie Archetypes

| Archetype | Role | Visual Silhouette | Behavior / Attack Pattern |
|---|---|---|---|
| **Shambler** | Core fodder | Green-glowing jagged zombie | Direct pursuit with soft boid separation |
| **Sprinter** | Pressure flanker | Lean cyan-streaked runner | Fast bursts, flanks player velocity vector |
| **Juggernaut Brute** | Tank / space-maker | Large armored octagon + orange glow | Stops, draws red telegraph line (`0.8s`), then charges at high speed |
| **Acid Spitter** | Ranged bullet-hell | Hunched lime-green spitter | Keeps `320px` distance, fires 3-way (later 5-way) glowing toxic-green projectile fans |
| **Bloater** | Area denial / death burst | Swollen pulsing yellow-green orb | Slow advance; on death or proximity explodes into an **8–12 bullet radial ring** + temporary toxic puddle |
| **Mortar Husk** | Artillery pressure | Bulky purple-backed lobber | Fires slow arcs to telegraphed red target circles on the ground (`1.2s` warning) |
| **Necro-Lich** | Bullet-hell caster | Floating violet diamond/robes | Fires rotating **spiral bullet patterns** + periodically summons 2 Shamblers |

### 8.2 Three Multi-Phase Bullet-Hell Bosses
Each Boss spawns with a dramatic warning siren, top-center Boss Health Bar, and cycles through telegraphed patterns (speeding up below 50% HP in Phase 2):
1. **The Broodmother:** Dual counter-rotating acid spirals + spawns 3 Bloaters + sweeping 12-bullet fan.
2. **Siege Behemoth:** Triple-telegraphed arena charge + radial shockwave bullet rings on impact + mortar barrage rings.
3. **Plague Archon:** Short-range blink teleport (telegraphed) + dense geometric concentric bullet rings with safe gaps + twin sweeping plasma beams.

### 8.3 Difficulty Presets (Host Configurable)
- **Normal:** Baseline HP, speed, and bullet density.
- **Hard:** `+35%` zombie HP, `+15%` zombie speed, `+25%` enemy projectile count, `+30%` Co-op score multiplier.
- **Nightmare:** `+75%` zombie HP, `+25%` zombie speed, denser boss curtains, `+65%` Co-op score multiplier.

---

## 9. Visual Direction & Procedural Audio

### 9.1 Dark Biohazard Neon-Tactical Aesthetic (PixiJS v8)
- **Palette:**
  - Arena floor: `#0d1117` dark slate with subtle `#1b2330` tactical grid lines, grime patches, and hazard stripes near cover.
  - Obstacles: `#242d3d` metallic/concrete bevels with crisp `#3b485e` edges and soft drop shadows.
  - Player & own/ally projectiles: `#38bdf8` (cyan), `#fbbf24` (amber), `#60a5fa` (electric blue) with additive glow halos.
  - Enemy PvP projectiles (BR): `#ff2a6d` (neon crimson/magenta) with sharp white cores.
  - Zombie projectiles: `#4ade80` (acid lime) and `#c084fc` (necro violet) with bright white centers for maximum bullet-hell contrast.
- **Procedural Sprites:** Baked to PixiJS `RenderTexture` / Canvas textures once at startup (articulated shoulders, visor/head, rotating gun barrel per weapon, distinct zombie silhouettes, boss auras).
- **Game Feel ("Juice"):**
  - Muzzle flashes, ejected shell particles, weapon recoil kickback.
  - Persistent fading ichor/scorch decals (capped ring buffer of ~250 decals).
  - Floating damage numbers (color-coded for normal, crit, burn, PvP, heal).
  - Micro screen-shake on explosions, boss slams, and taking damage.
  - Minimap (top-right corner) showing arena walls, storm circle, teammates, Supply Drops, and Bosses.

### 9.2 Procedural Web Audio Synthesizer (`AudioEngine`)
- Unlocked cleanly on first user gesture; master volume slider + mute toggle persisted in `localStorage`.
- Synthesized sounds with slight pitch jitter so rapid fire never sounds robotic:
  - Distinct gunshot profiles for all 4 starter + 4 evolved weapons
  - Wet zombie hit thud, critical zap, Bloater splat
  - Dash whoosh, level-up synth chord, card pick click
  - Supply drop horn, Boss siren, PvP grace-end horn, downed heartbeat, revive chime

---

## 10. Lobby, AI Bots & Persistence

### 10.1 Landing & Lobby UX
- **Landing Screen:** Nickname field (persisted in `localStorage`), **Create Room**, **Join Room** (5-char code input; auto-populated from `?room=CODE`), and **Leaderboards** button.
- **Lobby Screen:**
  - Copyable Room Code + Shareable Invite Link button.
  - Host controls: Mode (`Co-op` / `Battle Royale`), Difficulty (`Normal` / `Hard` / `Nightmare`), Bot Count (`0–11`, available in BR).
  - Starter Weapon selector (4 visual cards with weapon stats + evolution preview).
  - Player roster with ready indicators + Host **Start Match** button.

### 10.2 Battle Royale AI Bots
- Assigned fun survivor callsigns (`[BOT] Viper`, `[BOT] Rook`, etc.) and random starter weapons.
- Server-side steering AI:
  - Prioritizes moving inside the safe storm circle.
  - Seeks nearby XP gems, medkits, and uncontested Supply Drops.
  - Kites nearby zombies and dashes away from incoming high-density bullets.
  - Auto-picks sensible upgrades on level-up.
  - Engages enemy players/bots once the 20s PvP grace period expires.

### 10.3 SQLite Schema & API (`data/openoutburst.db`)
- **`coop_scores`**: `id`, `team_names` (JSON array), `player_count`, `difficulty`, `score`, `wave_reached`, `duration_sec`, `builds_json`, `created_at`
- **`br_stats`**: `nickname` (PRIMARY KEY), `wins`, `matches_played`, `player_kills`, `zombie_kills`, `best_placement`, `updated_at`
- **REST Endpoints:**
  - `GET /health` → `{ ok: true, rooms: N, players: M }`
  - `GET /api/leaderboard/coop?difficulty=all&limit=25`
  - `GET /api/leaderboard/br?limit=25`

---

## 11. Explicit Non-Goals (Scope Guardrails)

To keep the v1 release focused, maintainable, and rock-solid:
- **No user accounts, passwords, or OAuth** (nicknames + SQLite leaderboards only).
- **No mobile touch joystick** (desktop mouse + keyboard experience first).
- **No external image/audio asset packs or external CDNs** (100% self-contained bundle).
- **No voice/text chat** (use crisp killfeed, damage numbers, and revive/supply pings instead).
- **No horizontal multi-server sharding** (a single Node/TS instance cleanly hosts dozens of concurrent 12-player rooms).
