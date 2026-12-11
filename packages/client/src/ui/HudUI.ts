import {
  BOSS_DEFS,
  DIFFICULTY_PRESETS,
  MAX_PLAYERS_PER_ROOM,
  MODIFIER_UPGRADE_IDS,
  STARTER_WEAPONS,
  UPGRADE_DEFS,
  isBossArchetype,
} from '@openoutburst/shared';
import type {
  Difficulty,
  GameMode,
  MatchOverMessage,
  ScoreState,
  SnapshotPlayer,
  SnapshotSupplyDrop,
  StormState,
  UpgradeOfferMessage,
  WaveState,
} from '@openoutburst/shared';
import {
  Minimap,
  type MinimapMapData,
  type MinimapPlayer,
  type MinimapZombie,
} from './Minimap';

export interface HudCallbacks {
  onRematch?: () => void;
  onLeaveMatch?: () => void;
  onPickUpgrade?: (optionIndex: 0 | 1 | 2) => void;
  onOpenLeaderboards?: (tab: 'coop' | 'br') => void;
  onToggleMute?: () => void;
  onOpenSettings?: () => void;
}

export interface HudUpdateMeta {
  playerCount: number;
  pingMs: number;
  graceRemainingSec?: number;
  wave?: WaveState;
  score?: ScoreState;
  storm?: StormState;
  aliveCount?: number;
  totalPlayers?: number;
  inStorm?: boolean;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

function toHexColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function formatDuration(totalSec: number): string {
  const clamped = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export class HudUI {
  private readonly callbacks: HudCallbacks;
  private readonly stormVignetteEl: HTMLElement;
  private readonly hudEl: HTMLElement;
  private readonly upgradeDockEl: HTMLElement;
  private readonly matchOverEl: HTMLElement;

  private roomCode = '';
  private mode: GameMode = 'coop';
  private copyTimer: number | null = null;
  private isHost = false;
  private prevGraceRemainingSec = 0;

  // Top-left refs
  private roomBtn!: HTMLButtonElement;
  private modePill!: HTMLElement;
  private pingValEl!: HTMLElement;
  private playersValEl!: HTMLElement;
  private muteBtn!: HTMLButtonElement;
  private settingsBtn!: HTMLButtonElement;
  private rematchBtn!: HTMLButtonElement;

  // Top-center refs
  private graceBanner!: HTMLElement;
  private eventBannerEl!: HTMLElement;
  private eventBannerTimer: number | null = null;
  private coopPill!: HTMLElement;
  private wavePrimaryEl!: HTMLElement;
  private waveStatusEl!: HTMLElement;
  private scoreValEl!: HTMLElement;
  private comboBadgeEl!: HTMLElement;
  private brPill!: HTMLElement;
  private brAliveEl!: HTMLElement;
  private brStormEl!: HTMLElement;
  private brDpsEl!: HTMLElement;

  // Boss health bar refs
  private bossBarEl!: HTMLElement;
  private bossTitleEl!: HTMLElement;
  private bossNameEl!: HTMLElement;
  private bossPhaseEl!: HTMLElement;
  private bossHpTextEl!: HTMLElement;
  private bossHpFillEl!: HTMLElement;

  // Top-right minimap & killfeed
  private minimap!: Minimap;
  private killfeedEl!: HTMLElement;
  private readonly killfeedTimers = new Set<number>();

  // Center-bottom status alert banner
  private statusBannerEl!: HTMLElement;

  // Bottom-left refs
  private buildBarEl!: HTMLElement;
  private lastBuildKey = '';
  private weaponSwatch!: HTMLElement;
  private weaponNameEl!: HTMLElement;
  private weaponLvEl!: HTMLElement;
  private playerLevelBadge!: HTMLElement;
  private lifeStateBadge!: HTMLElement;
  private shieldMeterEl!: HTMLElement;
  private shieldTextEl!: HTMLElement;
  private shieldFillEl!: HTMLElement;
  private hpTextEl!: HTMLElement;
  private hpFillEl!: HTMLElement;
  private dashTextEl!: HTMLElement;
  private dashFillEl!: HTMLElement;
  private xpTextEl!: HTMLElement;
  private xpFillEl!: HTMLElement;

  // Match-over modal refs
  private matchOverRematchBtn: HTMLButtonElement | null = null;
  private matchOverWaitNote: HTMLElement | null = null;

  constructor(callbacks?: HudCallbacks) {
    this.callbacks = callbacks ?? {};
    this.stormVignetteEl = this.resolveContainer('hud-storm-vignette', 'hud-storm-vignette');
    this.hudEl = this.resolveContainer('hud-overlay', 'hud-overlay is-hidden');
    this.upgradeDockEl = this.resolveContainer('hud-upgrade-dock', 'hud-upgrade-dock is-hidden');
    this.matchOverEl = this.resolveContainer('match-over-overlay', 'screen-overlay is-hidden');
    this.buildDom();
  }

  show(meta: { roomCode: string; mode: GameMode; difficulty: Difficulty; isHost: boolean }): void {
    this.roomCode = meta.roomCode;
    this.mode = meta.mode;
    this.prevGraceRemainingSec = 0;
    this.roomBtn.textContent = `ROOM: ${meta.roomCode}`;

    const modeLabel = meta.mode === 'coop' ? 'CO-OP' : 'BR';
    const diffLabel = DIFFICULTY_PRESETS[meta.difficulty].label.toUpperCase();
    this.modePill.textContent = `${modeLabel} · ${diffLabel}`;

    this.setHost(meta.isHost);
    this.stormVignetteEl.classList.remove('isOutsideStorm');
    this.graceBanner.classList.add('is-hidden');
    this.clearEventBanner();
    this.clearKillfeed();
    this.coopPill.classList.add('is-hidden');
    this.brPill.classList.add('is-hidden');
    this.bossBarEl.classList.add('is-hidden');
    this.statusBannerEl.classList.add('is-hidden');
    this.lastBuildKey = '';
    this.buildBarEl.replaceChildren();
    this.hideUpgradeOffer();
    this.hideMatchOver();
    this.hudEl.classList.remove('is-hidden');
  }

  setAudioState(muted: boolean, volume: number): void {
    const isSilent = muted || volume <= 0.001;
    this.muteBtn.textContent = isSilent ? 'SFX MUTED' : `SFX ${Math.round(volume * 100)}%`;
    this.muteBtn.classList.toggle('is-muted', isSilent);
  }

  hide(): void {
    this.prevGraceRemainingSec = 0;
    this.stormVignetteEl.classList.remove('isOutsideStorm');
    this.hudEl.classList.add('is-hidden');
    this.graceBanner.classList.add('is-hidden');
    this.clearEventBanner();
    this.clearKillfeed();
    this.coopPill.classList.add('is-hidden');
    this.brPill.classList.add('is-hidden');
    this.bossBarEl.classList.add('is-hidden');
    this.statusBannerEl.classList.add('is-hidden');
    this.lastBuildKey = '';
    this.buildBarEl.replaceChildren();
    this.hideUpgradeOffer();
    this.hideMatchOver();
  }

  pushKillfeed(killerName: string, victimName: string, isLocalInvolved = false): void {
    const row = el('div', `hud-killfeed-row${isLocalInvolved ? ' is-local' : ''}`);
    row.appendChild(el('span', 'hud-killfeed-killer', killerName));
    row.appendChild(el('span', 'hud-killfeed-sep', '✕'));
    row.appendChild(el('span', 'hud-killfeed-victim', victimName));
    this.killfeedEl.appendChild(row);

    while (this.killfeedEl.children.length > 5) {
      this.killfeedEl.firstElementChild?.remove();
    }

    const fadeTimer = window.setTimeout(() => {
      this.killfeedTimers.delete(fadeTimer);
      row.classList.add('is-fading');
    }, 5000);
    const removeTimer = window.setTimeout(() => {
      this.killfeedTimers.delete(removeTimer);
      row.remove();
    }, 5500);
    this.killfeedTimers.add(fadeTimer);
    this.killfeedTimers.add(removeTimer);
  }

  showEventBanner(text: string, tone: 'amber' | 'cyan' | 'gold'): void {
    if (this.eventBannerTimer !== null) {
      window.clearTimeout(this.eventBannerTimer);
      this.eventBannerTimer = null;
    }
    this.eventBannerEl.textContent = text;
    this.eventBannerEl.className = `hud-event-banner tone-${tone}`;
    this.eventBannerTimer = window.setTimeout(() => {
      this.eventBannerEl.classList.add('is-hidden');
      this.eventBannerTimer = null;
    }, 3500);
  }

  loadMinimap(map: MinimapMapData): void {
    this.minimap.loadMap(map);
  }

  updateMinimap(
    players: readonly MinimapPlayer[],
    zombies: readonly MinimapZombie[],
    localPlayerId: string,
    supplyDrops?: readonly SnapshotSupplyDrop[],
    storm?: StormState,
  ): void {
    this.minimap.render({ players, zombies, localPlayerId, supplyDrops, storm });
  }

  setHost(isHost: boolean): void {
    this.isHost = isHost;
    this.rematchBtn.classList.toggle('is-hidden', !isHost);
    if (this.matchOverRematchBtn) {
      this.matchOverRematchBtn.classList.toggle('is-hidden', !isHost);
    }
    if (this.matchOverWaitNote) {
      this.matchOverWaitNote.classList.toggle('is-hidden', isHost);
    }
  }

  update(player: SnapshotPlayer, meta: HudUpdateMeta): void {
    const clampedPing = Math.max(0, Math.round(meta.pingMs));
    this.pingValEl.textContent = `${clampedPing} ms`;
    this.playersValEl.textContent = `${meta.playerCount}/${MAX_PLAYERS_PER_ROOM}`;

    const outsideStorm = Boolean(meta.inStorm && player.lifeState === 'alive');
    this.stormVignetteEl.classList.toggle('isOutsideStorm', outsideStorm);

    const graceSec = meta.graceRemainingSec ?? 0;
    if (graceSec > 0) {
      this.graceBanner.textContent = `PVP GRACE PERIOD: ${Math.ceil(graceSec)}s`;
      this.graceBanner.classList.remove('is-hidden');
    } else {
      this.graceBanner.classList.add('is-hidden');
      if (this.prevGraceRemainingSec > 0) {
        this.showEventBanner('PVP ACTIVE — ELIMINATE ALL RIVALS!', 'amber');
      }
    }
    this.prevGraceRemainingSec = graceSec;

    // Mode Status Pill (BR Survivors/Storm vs Co-op Wave/Score)
    if (this.mode === 'br') {
      this.coopPill.classList.add('is-hidden');
      this.bossBarEl.classList.add('is-hidden');
      this.brPill.classList.remove('is-hidden');

      const total = Math.max(1, meta.totalPlayers ?? meta.playerCount);
      const alive = Math.max(0, meta.aliveCount ?? meta.playerCount);
      this.brAliveEl.textContent = `ALIVE: ${alive} / ${total}`;

      if (meta.storm) {
        const phase = Math.max(1, meta.storm.phase);
        const remSec = Math.max(0, Math.ceil(meta.storm.phaseTimeRemainingSec));
        if (meta.storm.shrinking) {
          this.brStormEl.textContent = `STORM PH ${phase} · SHRINKING ${remSec}s`;
          this.brStormEl.classList.add('is-shrinking');
        } else {
          this.brStormEl.textContent = `STORM PH ${phase} · NEXT ${remSec}s`;
          this.brStormEl.classList.remove('is-shrinking');
        }

        if (outsideStorm && meta.storm.dps > 0) {
          this.brDpsEl.textContent = `${Math.round(meta.storm.dps)} DPS`;
          this.brDpsEl.classList.remove('is-hidden');
        } else {
          this.brDpsEl.classList.add('is-hidden');
        }
      } else {
        this.brStormEl.textContent = 'STORM PH 1 · STANDING BY';
        this.brStormEl.classList.remove('is-shrinking');
        this.brDpsEl.classList.add('is-hidden');
      }
    } else if (meta.wave) {
      this.brPill.classList.add('is-hidden');
      this.coopPill.classList.remove('is-hidden');
      this.wavePrimaryEl.textContent = `WAVE ${meta.wave.wave}`;

      if (meta.wave.inBreather) {
        const sec = Math.max(0, Math.ceil(meta.wave.breatherRemainingSec));
        this.waveStatusEl.textContent = `WAVE CLEAR — NEXT WAVE IN ${sec}s`;
        this.waveStatusEl.classList.add('is-breather');
      } else {
        const remaining = Math.max(0, meta.wave.zombiesRemaining);
        this.waveStatusEl.textContent = `ZOMBIES: ${remaining}`;
        this.waveStatusEl.classList.remove('is-breather');
      }

      const teamScore = Math.max(0, Math.round(meta.score?.teamScore ?? 0));
      this.scoreValEl.textContent = `SCORE ${teamScore.toLocaleString('en-US')}`;

      const combo = meta.score?.comboMultiplier ?? 1;
      if (combo > 1) {
        this.comboBadgeEl.textContent = `x${combo.toFixed(2)} COMBO`;
        this.comboBadgeEl.classList.remove('is-hidden');
      } else {
        this.comboBadgeEl.classList.add('is-hidden');
      }

      if (meta.wave.bossName) {
        const bossTitle =
          meta.wave.bossArchetype && isBossArchetype(meta.wave.bossArchetype)
            ? BOSS_DEFS[meta.wave.bossArchetype].title
            : 'APEX THREAT';
        const isPhase2 = meta.wave.bossPhase === 2;
        const bossMaxHp = Math.max(1, Math.round(meta.wave.bossMaxHp ?? 1));
        const bossHp = Math.max(0, Math.round(meta.wave.bossHp ?? bossMaxHp));
        const hpPct = Math.max(0, Math.min(100, (bossHp / bossMaxHp) * 100));

        this.bossTitleEl.textContent = bossTitle;
        this.bossNameEl.textContent = meta.wave.bossName.toUpperCase();
        this.bossPhaseEl.textContent = isPhase2 ? 'PHASE II // ENRAGED' : 'PHASE I';
        this.bossHpTextEl.textContent = `${bossHp.toLocaleString('en-US')} / ${bossMaxHp.toLocaleString('en-US')}`;
        this.bossHpFillEl.style.width = `${hpPct.toFixed(1)}%`;

        this.bossBarEl.classList.toggle('is-phase-2', isPhase2);
        this.bossPhaseEl.classList.toggle('is-phase-2', isPhase2);
        this.bossHpFillEl.classList.toggle('is-phase-2', isPhase2);
        this.bossBarEl.classList.remove('is-hidden');
      } else {
        this.bossBarEl.classList.add('is-hidden');
      }
    } else {
      this.brPill.classList.add('is-hidden');
      this.coopPill.classList.add('is-hidden');
      this.bossBarEl.classList.add('is-hidden');
    }

    // Center-bottom downed / spectating alert banner
    if (player.lifeState === 'downed') {
      const bleedSec = Math.max(0, player.bleedoutRemainingSec ?? 0).toFixed(1);
      this.statusBannerEl.textContent = `DOWNED — CRAWL TO TEAMMATE · BLEEDOUT ${bleedSec}s`;
      this.statusBannerEl.className = 'hud-status-banner is-downed';
    } else if (player.lifeState === 'spectating') {
      this.statusBannerEl.textContent =
        this.mode === 'br'
          ? 'ELIMINATED — SPECTATING SURVIVORS'
          : 'SPECTATING — RESPAWNS ON WAVE CLEAR';
      this.statusBannerEl.className = 'hud-status-banner is-spectating';
    } else {
      this.statusBannerEl.className = 'hud-status-banner is-hidden';
    }

    // Active weapon pill
    const weaponDef = STARTER_WEAPONS[player.weaponId];
    const hex = toHexColor(weaponDef.base.color);
    this.weaponSwatch.style.color = hex;
    this.weaponSwatch.style.backgroundColor = hex;

    if (player.evolvedWeaponId) {
      this.weaponNameEl.textContent = weaponDef.evolution.name;
      this.weaponLvEl.textContent = 'EVO';
    } else {
      this.weaponNameEl.textContent = weaponDef.name;
      this.weaponLvEl.textContent = `LV ${player.weaponLevel}`;
    }

    // Life state badge
    if (player.lifeState === 'downed') {
      const bleed =
        player.bleedoutRemainingSec !== undefined
          ? ` · ${Math.max(0, Math.ceil(player.bleedoutRemainingSec))}s`
          : '';
      this.lifeStateBadge.textContent = `DOWNED${bleed}`;
      this.lifeStateBadge.classList.remove('is-hidden');
    } else if (player.lifeState === 'spectating') {
      this.lifeStateBadge.textContent = 'SPECTATING';
      this.lifeStateBadge.classList.remove('is-hidden');
    } else {
      this.lifeStateBadge.classList.add('is-hidden');
    }

    // Player Level Badge
    this.playerLevelBadge.textContent = `LV ${Math.max(1, Math.floor(player.level))}`;

    // Shield bar (shown when maxShield > 0 or shield > 0)
    const maxShield = Math.max(0, Math.round(player.maxShield ?? 0));
    const curShield = Math.max(0, Math.round(player.shield));
    const showShield = maxShield > 0 || curShield > 0;
    this.shieldMeterEl.classList.toggle('is-hidden', !showShield);
    if (showShield) {
      const shieldDenom = Math.max(1, maxShield, curShield);
      const shieldRatio = Math.max(0, Math.min(1, curShield / shieldDenom));
      this.shieldFillEl.style.width = `${(shieldRatio * 100).toFixed(1)}%`;
      this.shieldTextEl.textContent =
        maxShield > 0 ? `${curShield} / ${maxShield}` : `${curShield}`;
    }

    // HP bar
    const maxHp = Math.max(1, Math.round(player.maxHp));
    const currentHp = Math.max(0, Math.round(player.hp));
    const hpRatio = Math.max(0, Math.min(1, player.hp / maxHp));
    this.hpFillEl.style.width = `${(hpRatio * 100).toFixed(1)}%`;
    this.hpFillEl.classList.toggle('is-low', hpRatio <= 0.3);

    const shieldSuffix = player.shield > 0 ? ` (+${Math.round(player.shield)} SHD)` : '';
    this.hpTextEl.textContent = `HP ${currentHp} / ${maxHp}${shieldSuffix}`;

    // Dash cooldown bar
    const dashCd = Math.max(0, player.dashCooldownSec);
    if (dashCd <= 0) {
      this.dashTextEl.textContent = 'DASH READY';
      this.dashTextEl.classList.add('is-ready');
      this.dashFillEl.style.width = '100%';
      this.dashFillEl.classList.add('is-ready');
    } else {
      const maxCd = Math.max(0.01, player.dashMaxCooldownSec);
      const recharge = Math.max(0, Math.min(1, 1 - dashCd / maxCd));
      this.dashTextEl.textContent = `${dashCd.toFixed(1)}s`;
      this.dashTextEl.classList.remove('is-ready');
      this.dashFillEl.style.width = `${(recharge * 100).toFixed(1)}%`;
      this.dashFillEl.classList.remove('is-ready');
    }

    // XP progress bar
    const xpToNext = Math.max(1, Math.round(player.xpToNext));
    const curXp = Math.max(0, Math.round(player.xp));
    const xpRatio = Math.max(0, Math.min(1, curXp / xpToNext));
    this.xpFillEl.style.width = `${(xpRatio * 100).toFixed(1)}%`;
    this.xpTextEl.textContent = `${curXp} / ${xpToNext} XP`;

    // Compact Active Build HUD Bar
    this.updateBuildBar(player);
  }

  showUpgradeOffer(offer: UpgradeOfferMessage): void {
    this.upgradeDockEl.replaceChildren();

    const header = el('div', 'hud-upgrade-header');
    header.appendChild(
      el('span', 'hud-upgrade-title', 'LEVEL UP — CHOOSE UPGRADE [1 / 2 / 3]'),
    );
    if (offer.queueCount > 1) {
      header.appendChild(
        el('span', 'hud-upgrade-queue-badge', `QUEUED: +${offer.queueCount - 1}`),
      );
    }

    const cardsRow = el('div', 'hud-upgrade-cards');
    const indices = [0, 1, 2] as const;

    for (const index of indices) {
      const card = offer.choices[index];
      const cardBtn = el('button', `upgrade-card rarity-${card.rarity}`);
      cardBtn.type = 'button';

      const cardTop = el('div', 'upgrade-card-top');
      const leftCluster = el('div', 'upgrade-card-left');
      leftCluster.appendChild(el('span', 'upgrade-keycap', `[${index + 1}]`));
      leftCluster.appendChild(el('span', 'upgrade-icon-badge', card.icon));

      cardTop.appendChild(leftCluster);
      cardTop.appendChild(el('span', 'upgrade-rarity-tag', card.rarity.toUpperCase()));

      const titleEl = el('div', 'upgrade-card-title', card.title);
      const descEl = el('div', 'upgrade-card-desc', card.description);
      const statPill = el('div', 'upgrade-stat-pill', card.statDelta);

      cardBtn.appendChild(cardTop);
      cardBtn.appendChild(titleEl);
      cardBtn.appendChild(descEl);
      cardBtn.appendChild(statPill);

      cardBtn.addEventListener('click', () => {
        this.hideUpgradeOffer();
        this.callbacks.onPickUpgrade?.(index);
      });

      cardsRow.appendChild(cardBtn);
    }

    this.upgradeDockEl.appendChild(header);
    this.upgradeDockEl.appendChild(cardsRow);
    this.upgradeDockEl.classList.remove('is-hidden');
  }

  hideUpgradeOffer(): void {
    this.upgradeDockEl.classList.add('is-hidden');
    this.upgradeDockEl.replaceChildren();
  }

  showMatchOver(msg: MatchOverMessage, isHost: boolean, localPlayerId?: string): void {
    this.isHost = isHost;
    this.stormVignetteEl.classList.remove('isOutsideStorm');
    this.clearEventBanner();
    this.statusBannerEl.classList.add('is-hidden');
    this.hideUpgradeOffer();
    this.matchOverEl.replaceChildren();

    const shell = el('section', 'tactical-shell match-over-shell');

    const sortedPlayers = [...msg.summary.players].sort((a, b) => {
      if (a.placement !== b.placement) {
        return a.placement - b.placement;
      }
      return b.zombieKills + b.playerKills - (a.zombieKills + a.playerKills);
    });

    const isBr = msg.mode === 'br';
    const localEntry = localPlayerId
      ? sortedPlayers.find((p) => p.id === localPlayerId)
      : undefined;
    const winnerEntry = msg.winnerId
      ? sortedPlayers.find((p) => p.id === msg.winnerId)
      : sortedPlayers[0];
    const localWonBr = isBr && Boolean(msg.winnerId && msg.winnerId === localPlayerId);

    // Header
    const header = el('header', 'shell-header match-over-header');
    const titleStack = el('div', 'brand-stack');
    const modeTag = isBr ? 'BATTLE ROYALE REPORT' : 'CO-OP EXTRACTION REPORT';
    titleStack.appendChild(el('span', 'brand-eyebrow', modeTag));

    let titleLabel: string;
    let titleToneClass: string;
    let badgeLabel: string;
    let badgeToneClass: string;

    if (isBr) {
      if (localWonBr) {
        titleLabel = 'VICTORY ROYALE';
        titleToneClass = 'is-royale';
        badgeLabel = '#1 PLACE · LAST SURVIVOR';
        badgeToneClass = 'is-royale';
      } else {
        const placeNum = localEntry?.placement ?? sortedPlayers.length;
        titleLabel = `MATCH COMPLETE — #${placeNum} PLACE`;
        titleToneClass = placeNum <= 3 ? 'is-victory' : 'is-wipe';
        badgeLabel = winnerEntry ? `WINNER: ${winnerEntry.nickname}` : 'MATCH COMPLETE';
        badgeToneClass = placeNum <= 3 ? 'is-victory' : 'is-wipe';
      }
    } else {
      titleLabel = msg.victory ? 'VICTORY' : 'FULL TEAM WIPE';
      titleToneClass = msg.victory ? 'is-victory' : 'is-wipe';
      badgeLabel = msg.victory ? 'SQUAD SURVIVED' : 'SQUAD ELIMINATED';
      badgeToneClass = msg.victory ? 'is-victory' : 'is-wipe';
    }

    const titleEl = el('h2', `match-over-title ${titleToneClass}`, titleLabel);
    titleStack.appendChild(titleEl);

    const diffLabel = DIFFICULTY_PRESETS[msg.summary.difficulty].label.toUpperCase();
    const badgeEl = el('div', `match-over-badge ${badgeToneClass}`, badgeLabel);
    header.appendChild(titleStack);
    header.appendChild(badgeEl);
    shell.appendChild(header);

    // Summary metrics grid
    const metricsGrid = el('div', 'match-over-metrics');
    const metrics: Array<{ label: string; value: string; accent?: string }> = isBr
      ? [
          {
            label: 'PLACEMENT',
            value: localEntry ? `#${localEntry.placement}` : `#${sortedPlayers.length}`,
            accent: localWonBr ? 'is-gold' : 'is-cyan',
          },
          {
            label: 'PVP KILLS',
            value: String(localEntry?.playerKills ?? 0),
          },
          {
            label: 'ZOMBIE KILLS',
            value: (localEntry?.zombieKills ?? 0).toLocaleString('en-US'),
          },
          {
            label: 'DURATION',
            value: formatDuration(msg.summary.durationSec),
          },
        ]
      : [
          {
            label: 'WAVE REACHED',
            value:
              msg.summary.waveReached !== undefined ? `WAVE ${msg.summary.waveReached}` : 'BR',
          },
          {
            label: 'FINAL TEAM SCORE',
            value: Math.max(0, Math.round(msg.summary.teamScore ?? 0)).toLocaleString('en-US'),
            accent: 'is-cyan',
          },
          {
            label: 'DURATION',
            value: formatDuration(msg.summary.durationSec),
          },
          {
            label: 'DIFFICULTY',
            value: diffLabel,
          },
        ];

    for (const metric of metrics) {
      const card = el('div', 'match-metric-card');
      card.appendChild(el('span', 'match-metric-label', metric.label));
      card.appendChild(
        el(
          'span',
          `match-metric-value${metric.accent ? ` ${metric.accent}` : ''}`,
          metric.value,
        ),
      );
      metricsGrid.appendChild(card);
    }
    shell.appendChild(metricsGrid);

    // Per-player breakdown table
    const tablePanel = el('div', 'tactical-panel');
    const tableHeader = el('div', 'panel-header-row');
    tableHeader.appendChild(
      el('span', 'panel-label', isBr ? 'BATTLE ROYALE STANDINGS' : 'SQUAD PERFORMANCE BREAKDOWN'),
    );
    if (msg.leaderboardUpdated) {
      tableHeader.appendChild(
        el('span', 'host-controls-tag is-host leaderboard-updated-badge', 'LEADERBOARD UPDATED'),
      );
    }
    tablePanel.appendChild(tableHeader);

    const tableWrap = el('div', 'match-table-wrap');
    const table = el('table', 'match-summary-table');

    const thead = el('thead');
    const headRow = el('tr');
    const columns = isBr
      ? ['Place', 'Survivor', 'Weapon', 'PvP Kills', 'Zombies', 'Damage']
      : ['Survivor', 'Weapon', 'Kills', 'Damage', 'Revives'];
    for (const col of columns) {
      headRow.appendChild(el('th', undefined, col));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = el('tbody');

    for (const p of sortedPlayers) {
      const row = el('tr');
      if (msg.winnerId && p.id === msg.winnerId) {
        row.classList.add('is-winner');
      }

      const survivorTd = el('td', 'match-cell-survivor');
      const nameWrap = el('div', 'match-survivor-wrap');
      nameWrap.appendChild(el('span', 'match-survivor-name', p.nickname));
      if (localPlayerId && p.id === localPlayerId) {
        nameWrap.appendChild(el('span', 'mini-badge badge-you', 'YOU'));
      }
      if (p.isBot) {
        nameWrap.appendChild(el('span', 'mini-badge badge-bot', 'BOT'));
      }
      survivorTd.appendChild(nameWrap);

      const weaponDef = STARTER_WEAPONS[p.weaponId];
      const weaponName = p.evolvedWeaponId ? weaponDef.evolution.name : weaponDef.name;
      const weaponTd = el('td', 'match-cell-weapon');
      const weaponWrap = el('div', 'match-weapon-wrap');
      const dot = el('span', 'weapon-swatch');
      const hex = toHexColor(weaponDef.base.color);
      dot.style.color = hex;
      dot.style.backgroundColor = hex;
      weaponWrap.appendChild(dot);
      weaponWrap.appendChild(el('span', undefined, `${weaponName} · LV ${p.level}`));
      weaponTd.appendChild(weaponWrap);

      const dmgTd = el(
        'td',
        'match-cell-num',
        Math.round(p.damageDealt).toLocaleString('en-US'),
      );

      if (isBr) {
        const placeTd = el(
          'td',
          `match-cell-place${p.placement === 1 ? ' is-first' : ''}`,
          `#${p.placement}`,
        );
        const pvpTd = el('td', 'match-cell-num', String(p.playerKills));
        const zomTd = el('td', 'match-cell-num', p.zombieKills.toLocaleString('en-US'));
        row.appendChild(placeTd);
        row.appendChild(survivorTd);
        row.appendChild(weaponTd);
        row.appendChild(pvpTd);
        row.appendChild(zomTd);
        row.appendChild(dmgTd);
      } else {
        const killsTotal = p.zombieKills + p.playerKills;
        const killsTd = el('td', 'match-cell-num', killsTotal.toLocaleString('en-US'));
        const revivesTd = el('td', 'match-cell-num', String(p.revives));
        row.appendChild(survivorTd);
        row.appendChild(weaponTd);
        row.appendChild(killsTd);
        row.appendChild(dmgTd);
        row.appendChild(revivesTd);
      }
      tbody.appendChild(row);
    }

    table.appendChild(tbody);
    tableWrap.appendChild(table);
    tablePanel.appendChild(tableWrap);
    shell.appendChild(tablePanel);

    // Footer actions
    const footer = el('footer', 'lobby-footer match-over-footer');
    const leaveBtn = el('button', 'ui-btn ui-btn-leave', 'Leave to Menu');
    leaveBtn.type = 'button';
    leaveBtn.addEventListener('click', () => {
      this.callbacks.onLeaveMatch?.();
    });

    const rightActions = el('div', 'lobby-footer-right');
    const waitNote = el(
      'span',
      `waiting-host-note${this.isHost ? ' is-hidden' : ''}`,
      'Waiting for host to start rematch...',
    );
    const leaderboardsBtn = el('button', 'ui-btn ui-btn-amber', 'Leaderboards');
    leaderboardsBtn.type = 'button';
    leaderboardsBtn.addEventListener('click', () => {
      this.callbacks.onOpenLeaderboards?.(msg.mode);
    });
    const rematchBtn = el(
      'button',
      `ui-btn ui-btn-cyan${this.isHost ? '' : ' is-hidden'}`,
      'Return to Lobby / Rematch',
    );
    rematchBtn.type = 'button';
    rematchBtn.addEventListener('click', () => {
      this.callbacks.onRematch?.();
    });

    this.matchOverWaitNote = waitNote;
    this.matchOverRematchBtn = rematchBtn;

    rightActions.appendChild(waitNote);
    rightActions.appendChild(leaderboardsBtn);
    rightActions.appendChild(rematchBtn);
    footer.appendChild(leaveBtn);
    footer.appendChild(rightActions);
    shell.appendChild(footer);

    this.matchOverEl.appendChild(shell);
    this.matchOverEl.classList.remove('is-hidden');
  }

  hideMatchOver(): void {
    this.matchOverEl.classList.add('is-hidden');
    this.matchOverRematchBtn = null;
    this.matchOverWaitNote = null;
  }

  private resolveContainer(id: string, defaultClass: string): HTMLElement {
    const existing = document.getElementById(id);
    if (existing) {
      return existing;
    }
    const created = el('div', defaultClass);
    created.id = id;
    document.body.appendChild(created);
    return created;
  }

  private buildDom(): void {
    this.hudEl.replaceChildren();

    // Top-left bar
    const topLeft = el('div', 'hud-top-left');

    this.roomBtn = el('button', 'hud-chip hud-room-btn', 'ROOM: -----');
    this.roomBtn.type = 'button';
    this.roomBtn.title = 'Copy invite link';
    this.roomBtn.addEventListener('click', () => {
      if (!this.roomCode) {
        return;
      }
      const inviteUrl = `${window.location.origin}${window.location.pathname}?room=${this.roomCode}`;
      this.copyInviteUrl(inviteUrl);
    });

    this.modePill = el('div', 'hud-chip', 'CO-OP · NORMAL');

    const netPill = el('div', 'hud-chip');
    this.pingValEl = el('span', undefined, '0 ms');
    const divider = el('span', 'hud-net-divider', '·');
    this.playersValEl = el('span', undefined, `1/${MAX_PLAYERS_PER_ROOM}`);
    netPill.appendChild(this.pingValEl);
    netPill.appendChild(divider);
    netPill.appendChild(this.playersValEl);

    this.muteBtn = el('button', 'hud-audio-btn', 'SFX ON');
    this.muteBtn.type = 'button';
    this.muteBtn.title = 'Toggle audio mute';
    this.muteBtn.addEventListener('click', () => {
      this.callbacks.onToggleMute?.();
    });

    this.settingsBtn = el('button', 'hud-audio-btn', 'ESC · AUDIO');
    this.settingsBtn.type = 'button';
    this.settingsBtn.title = 'Open tactical settings (Esc)';
    this.settingsBtn.addEventListener('click', () => {
      this.callbacks.onOpenSettings?.();
    });

    this.rematchBtn = el('button', 'hud-btn hud-btn-rematch is-hidden', 'Lobby / Rematch');
    this.rematchBtn.type = 'button';
    this.rematchBtn.addEventListener('click', () => {
      this.callbacks.onRematch?.();
    });

    const leaveBtn = el('button', 'hud-btn hud-btn-leave', 'Leave');
    leaveBtn.type = 'button';
    leaveBtn.addEventListener('click', () => {
      this.callbacks.onLeaveMatch?.();
    });

    topLeft.appendChild(this.roomBtn);
    topLeft.appendChild(this.modePill);
    topLeft.appendChild(netPill);
    topLeft.appendChild(this.muteBtn);
    topLeft.appendChild(this.settingsBtn);
    topLeft.appendChild(this.rematchBtn);
    topLeft.appendChild(leaveBtn);

    // Top-center container (Co-op Wave/Score pill + BR Grace banner)
    const topCenter = el('div', 'hud-top-center');

    this.coopPill = el('div', 'hud-coop-pill is-hidden');
    this.wavePrimaryEl = el('span', 'hud-coop-wave', 'WAVE 1');
    this.waveStatusEl = el('span', 'hud-coop-status', 'ZOMBIES: 0');
    const sep1 = el('span', 'hud-net-divider', '|');
    this.scoreValEl = el('span', 'hud-coop-score', 'SCORE 0');
    this.comboBadgeEl = el('span', 'hud-combo-badge is-hidden', 'x1.00 COMBO');

    this.coopPill.appendChild(this.wavePrimaryEl);
    this.coopPill.appendChild(this.waveStatusEl);
    this.coopPill.appendChild(sep1);
    this.coopPill.appendChild(this.scoreValEl);
    this.coopPill.appendChild(this.comboBadgeEl);

    this.brPill = el('div', 'hud-br-pill is-hidden');
    this.brAliveEl = el('span', 'hud-br-alive', 'ALIVE: 12 / 12');
    const sepBr = el('span', 'hud-net-divider', '|');
    this.brStormEl = el('span', 'hud-br-storm', 'STORM PH 1 · NEXT 20s');
    this.brDpsEl = el('span', 'hud-br-dps is-hidden', '5 DPS');
    this.brPill.appendChild(this.brAliveEl);
    this.brPill.appendChild(sepBr);
    this.brPill.appendChild(this.brStormEl);
    this.brPill.appendChild(this.brDpsEl);

    // Top-center Boss Health Bar (right below Co-op Wave/Score pill)
    this.bossBarEl = el('div', 'hud-boss-bar is-hidden');
    this.bossBarEl.id = 'hud-boss-bar';

    const bossHeader = el('div', 'hud-boss-header');
    const bossTitleGroup = el('div', 'hud-boss-title-group');
    this.bossTitleEl = el('span', 'hud-boss-title', 'SWARM MATRIARCH');
    this.bossNameEl = el('span', 'hud-boss-name', 'THE BROODMOTHER');
    bossTitleGroup.appendChild(this.bossTitleEl);
    bossTitleGroup.appendChild(this.bossNameEl);

    const bossMetaGroup = el('div', 'hud-boss-meta-group');
    this.bossPhaseEl = el('span', 'hud-boss-phase', 'PHASE I');
    this.bossHpTextEl = el('span', 'hud-boss-hp-text', '1,800 / 1,800');
    bossMetaGroup.appendChild(this.bossPhaseEl);
    bossMetaGroup.appendChild(this.bossHpTextEl);

    bossHeader.appendChild(bossTitleGroup);
    bossHeader.appendChild(bossMetaGroup);

    const bossTrack = el('div', 'hud-boss-track');
    this.bossHpFillEl = el('div', 'hud-boss-fill');
    const bossSegments = el('div', 'hud-boss-segments');
    bossTrack.appendChild(this.bossHpFillEl);
    bossTrack.appendChild(bossSegments);

    this.bossBarEl.appendChild(bossHeader);
    this.bossBarEl.appendChild(bossTrack);

    this.graceBanner = el('div', 'hud-grace-banner is-hidden', 'PVP GRACE PERIOD: 20s');
    this.eventBannerEl = el('div', 'hud-event-banner is-hidden');
    this.eventBannerEl.id = 'hud-event-banner';
    topCenter.appendChild(this.coopPill);
    topCenter.appendChild(this.brPill);
    topCenter.appendChild(this.bossBarEl);
    topCenter.appendChild(this.graceBanner);
    topCenter.appendChild(this.eventBannerEl);

    // Top-right tactical minimap + killfeed
    const topRight = el('div', 'hud-top-right');
    const minimapBox = el('div', 'hud-minimap');
    minimapBox.id = 'hud-minimap';
    const minimapHeader = el('div', 'hud-minimap-header');
    minimapHeader.appendChild(el('span', 'hud-minimap-label', 'RADAR'));
    minimapHeader.appendChild(el('span', 'hud-minimap-dot'));
    const minimapMount = el('div', 'hud-minimap-mount');
    this.minimap = new Minimap(minimapMount);
    minimapBox.appendChild(minimapHeader);
    minimapBox.appendChild(minimapMount);

    this.killfeedEl = el('div', 'hud-killfeed');
    this.killfeedEl.id = 'hud-killfeed';
    topRight.appendChild(minimapBox);
    topRight.appendChild(this.killfeedEl);

    // Center-bottom status alert banner (Downed / Spectating)
    this.statusBannerEl = el('div', 'hud-status-banner is-hidden');

    // Bottom-left vitals card + compact active build bar directly above it
    const bottomLeft = el('div', 'hud-bottom-left');
    this.buildBarEl = el('div', 'hud-build-bar');
    this.buildBarEl.id = 'hud-build-bar';
    const vitalsCard = el('div', 'hud-vitals-card');

    const vitalsTop = el('div', 'hud-vitals-top');
    const weaponPill = el('div', 'hud-weapon-pill');
    this.weaponSwatch = el('span', 'weapon-swatch');
    this.weaponNameEl = el('span', 'hud-weapon-name', 'Pulse AR');
    this.weaponLvEl = el('span', 'hud-weapon-lv', 'LV 1');
    weaponPill.appendChild(this.weaponSwatch);
    weaponPill.appendChild(this.weaponNameEl);
    weaponPill.appendChild(this.weaponLvEl);

    const vitalsRight = el('div', 'hud-vitals-badges');
    this.playerLevelBadge = el('span', 'hud-level-badge', 'LV 1');
    this.lifeStateBadge = el('span', 'hud-lifestate-badge is-hidden', 'DOWNED');
    vitalsRight.appendChild(this.lifeStateBadge);
    vitalsRight.appendChild(this.playerLevelBadge);

    vitalsTop.appendChild(weaponPill);
    vitalsTop.appendChild(vitalsRight);

    // Shield meter (shown when overshield active or unlocked)
    this.shieldMeterEl = el('div', 'hud-meter hud-shield-meter is-hidden');
    const shieldHeader = el('div', 'hud-meter-header');
    shieldHeader.appendChild(el('span', 'hud-meter-label', 'SHIELD'));
    this.shieldTextEl = el('span', 'hud-meter-value hud-shield-value', '0 / 0');
    shieldHeader.appendChild(this.shieldTextEl);
    const shieldTrack = el('div', 'hud-bar-track');
    this.shieldFillEl = el('div', 'hud-bar-fill hud-shield-fill');
    shieldTrack.appendChild(this.shieldFillEl);
    this.shieldMeterEl.appendChild(shieldHeader);
    this.shieldMeterEl.appendChild(shieldTrack);

    // HP meter
    const hpMeter = el('div', 'hud-meter');
    const hpHeader = el('div', 'hud-meter-header');
    hpHeader.appendChild(el('span', 'hud-meter-label', 'VITALS'));
    this.hpTextEl = el('span', 'hud-meter-value', 'HP 100 / 100');
    hpHeader.appendChild(this.hpTextEl);
    const hpTrack = el('div', 'hud-bar-track');
    this.hpFillEl = el('div', 'hud-bar-fill hud-hp-fill');
    hpTrack.appendChild(this.hpFillEl);
    hpMeter.appendChild(hpHeader);
    hpMeter.appendChild(hpTrack);

    // Dash meter
    const dashMeter = el('div', 'hud-meter');
    const dashHeader = el('div', 'hud-meter-header');
    dashHeader.appendChild(el('span', 'hud-meter-label', 'THRUSTER'));
    this.dashTextEl = el('span', 'hud-meter-value is-ready', 'DASH READY');
    dashHeader.appendChild(this.dashTextEl);
    const dashTrack = el('div', 'hud-bar-track');
    this.dashFillEl = el('div', 'hud-bar-fill hud-dash-fill is-ready');
    dashTrack.appendChild(this.dashFillEl);
    dashMeter.appendChild(dashHeader);
    dashMeter.appendChild(dashTrack);

    // XP progress meter
    const xpMeter = el('div', 'hud-meter hud-xp-meter');
    const xpHeader = el('div', 'hud-meter-header');
    xpHeader.appendChild(el('span', 'hud-meter-label', 'EXPERIENCE'));
    this.xpTextEl = el('span', 'hud-meter-value hud-xp-value', '0 / 45 XP');
    xpHeader.appendChild(this.xpTextEl);
    const xpTrack = el('div', 'hud-bar-track hud-xp-track');
    this.xpFillEl = el('div', 'hud-bar-fill hud-xp-fill');
    this.xpFillEl.style.width = '0%';
    xpTrack.appendChild(this.xpFillEl);
    xpMeter.appendChild(xpHeader);
    xpMeter.appendChild(xpTrack);

    vitalsCard.appendChild(vitalsTop);
    vitalsCard.appendChild(this.shieldMeterEl);
    vitalsCard.appendChild(hpMeter);
    vitalsCard.appendChild(dashMeter);
    vitalsCard.appendChild(xpMeter);
    bottomLeft.appendChild(this.buildBarEl);
    bottomLeft.appendChild(vitalsCard);

    // Bottom-right controls legend
    const bottomRight = el('div', 'hud-bottom-right');
    bottomRight.appendChild(
      el(
        'div',
        'hud-controls-legend',
        'WASD Move · Mouse Fire · Space Dash · Tab Score · Esc Audio',
      ),
    );

    this.hudEl.appendChild(topLeft);
    this.hudEl.appendChild(topCenter);
    this.hudEl.appendChild(topRight);
    this.hudEl.appendChild(this.statusBannerEl);
    this.hudEl.appendChild(bottomLeft);
    this.hudEl.appendChild(bottomRight);
  }

  private clearKillfeed(): void {
    for (const timer of this.killfeedTimers) {
      window.clearTimeout(timer);
    }
    this.killfeedTimers.clear();
    if (this.killfeedEl) {
      this.killfeedEl.replaceChildren();
    }
  }

  private clearEventBanner(): void {
    if (this.eventBannerTimer !== null) {
      window.clearTimeout(this.eventBannerTimer);
      this.eventBannerTimer = null;
    }
    this.eventBannerEl.className = 'hud-event-banner is-hidden';
    this.eventBannerEl.textContent = '';
  }

  private updateBuildBar(player: SnapshotPlayer): void {
    const subs = player.subWeapons.slice(0, 3);
    const activeMods: Array<{ tag: string; count: number }> = [];
    if (player.mods) {
      for (const modId of MODIFIER_UPGRADE_IDS) {
        const count = player.mods[modId] ?? 0;
        if (count > 0) {
          activeMods.push({ tag: UPGRADE_DEFS[modId].shortTag, count });
        }
      }
    }

    const subKey = subs.map((s) => `${s.id}:${s.level}`).join(',');
    const modKey = activeMods.map((m) => `${m.tag}:${m.count}`).join(',');
    const buildKey = `${player.weaponId}|${player.weaponLevel}|${player.evolvedWeaponId ?? ''}|${subKey}|${modKey}`;
    if (buildKey === this.lastBuildKey) {
      return;
    }
    this.lastBuildKey = buildKey;

    const nodes: HTMLElement[] = [];
    const weaponDef = STARTER_WEAPONS[player.weaponId];

    // Primary weapon chip
    const primaryChip = el(
      'span',
      `hud-build-chip is-primary${player.evolvedWeaponId ? ' is-evolved' : ''}`,
    );
    const swatch = el('span', 'hud-build-swatch');
    const hex = player.evolvedWeaponId ? '#fbbf24' : toHexColor(weaponDef.base.color);
    swatch.style.color = hex;
    swatch.style.backgroundColor = hex;
    primaryChip.appendChild(swatch);

    if (player.evolvedWeaponId) {
      primaryChip.appendChild(
        el('span', 'hud-build-chip-text', `EVO // ${weaponDef.evolution.name}`),
      );
    } else {
      primaryChip.appendChild(
        el('span', 'hud-build-chip-text', `${weaponDef.name} LV ${player.weaponLevel}`),
      );
    }
    nodes.push(primaryChip);

    // Sub-weapon chips (up to 3 slots)
    for (const sw of subs) {
      const def = UPGRADE_DEFS[sw.id];
      const toneClass = def.rarity === 'epic' ? 'is-sub-violet' : 'is-sub-cyan';
      nodes.push(
        el('span', `hud-build-chip ${toneClass}`, `${def.shortTag} Lv${sw.level}`),
      );
    }

    // Modifier stack chips
    for (const mod of activeMods) {
      nodes.push(el('span', 'hud-build-chip is-mod', `${mod.tag} ×${mod.count}`));
    }

    this.buildBarEl.replaceChildren(...nodes);
  }

  private copyInviteUrl(inviteUrl: string): void {
    const flashCopied = (): void => {
      this.roomBtn.textContent = 'COPIED!';
      if (this.copyTimer !== null) {
        window.clearTimeout(this.copyTimer);
      }
      this.copyTimer = window.setTimeout(() => {
        this.roomBtn.textContent = `ROOM: ${this.roomCode}`;
        this.copyTimer = null;
      }, 1500);
    };

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard
        .writeText(inviteUrl)
        .then(flashCopied)
        .catch(() => {
          this.fallbackCopy(inviteUrl);
          flashCopied();
        });
      return;
    }

    this.fallbackCopy(inviteUrl);
    flashCopied();
  }

  private fallbackCopy(text: string): void {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand('copy');
    } catch {
      // Ignore clipboard failures
    }
    document.body.removeChild(textarea);
  }
}
