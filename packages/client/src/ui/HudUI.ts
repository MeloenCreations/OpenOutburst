import {
  BOSS_DEFS,
  DIFFICULTY_PRESETS,
  MAX_PLAYERS_PER_ROOM,
  STARTER_WEAPONS,
  isBossArchetype,
} from '@openoutburst/shared';
import type {
  Difficulty,
  GameMode,
  MatchOverMessage,
  ScoreState,
  SnapshotPlayer,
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
}

export interface HudUpdateMeta {
  playerCount: number;
  pingMs: number;
  graceRemainingSec?: number;
  wave?: WaveState;
  score?: ScoreState;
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
  private readonly hudEl: HTMLElement;
  private readonly matchOverEl: HTMLElement;

  private roomCode = '';
  private copyTimer: number | null = null;
  private isHost = false;

  // Top-left refs
  private roomBtn!: HTMLButtonElement;
  private modePill!: HTMLElement;
  private pingValEl!: HTMLElement;
  private playersValEl!: HTMLElement;
  private rematchBtn!: HTMLButtonElement;

  // Top-center refs
  private graceBanner!: HTMLElement;
  private coopPill!: HTMLElement;
  private wavePrimaryEl!: HTMLElement;
  private waveStatusEl!: HTMLElement;
  private scoreValEl!: HTMLElement;
  private comboBadgeEl!: HTMLElement;

  // Boss health bar refs
  private bossBarEl!: HTMLElement;
  private bossTitleEl!: HTMLElement;
  private bossNameEl!: HTMLElement;
  private bossPhaseEl!: HTMLElement;
  private bossHpTextEl!: HTMLElement;
  private bossHpFillEl!: HTMLElement;

  // Top-right minimap
  private minimap!: Minimap;

  // Center-bottom status alert banner
  private statusBannerEl!: HTMLElement;

  // Bottom-left refs
  private weaponSwatch!: HTMLElement;
  private weaponNameEl!: HTMLElement;
  private weaponLvEl!: HTMLElement;
  private lifeStateBadge!: HTMLElement;
  private hpTextEl!: HTMLElement;
  private hpFillEl!: HTMLElement;
  private dashTextEl!: HTMLElement;
  private dashFillEl!: HTMLElement;

  // Match-over modal refs
  private matchOverRematchBtn: HTMLButtonElement | null = null;
  private matchOverWaitNote: HTMLElement | null = null;

  constructor(callbacks?: HudCallbacks) {
    this.callbacks = callbacks ?? {};
    this.hudEl = this.resolveContainer('hud-overlay', 'hud-overlay is-hidden');
    this.matchOverEl = this.resolveContainer('match-over-overlay', 'screen-overlay is-hidden');
    this.buildDom();
  }

  show(meta: { roomCode: string; mode: GameMode; difficulty: Difficulty; isHost: boolean }): void {
    this.roomCode = meta.roomCode;
    this.roomBtn.textContent = `ROOM: ${meta.roomCode}`;

    const modeLabel = meta.mode === 'coop' ? 'CO-OP' : 'BR';
    const diffLabel = DIFFICULTY_PRESETS[meta.difficulty].label.toUpperCase();
    this.modePill.textContent = `${modeLabel} · ${diffLabel}`;

    this.setHost(meta.isHost);
    this.graceBanner.classList.add('is-hidden');
    this.coopPill.classList.add('is-hidden');
    this.bossBarEl.classList.add('is-hidden');
    this.statusBannerEl.classList.add('is-hidden');
    this.hideMatchOver();
    this.hudEl.classList.remove('is-hidden');
  }

  hide(): void {
    this.hudEl.classList.add('is-hidden');
    this.graceBanner.classList.add('is-hidden');
    this.coopPill.classList.add('is-hidden');
    this.bossBarEl.classList.add('is-hidden');
    this.statusBannerEl.classList.add('is-hidden');
    this.hideMatchOver();
  }

  loadMinimap(map: MinimapMapData): void {
    this.minimap.loadMap(map);
  }

  updateMinimap(
    players: readonly MinimapPlayer[],
    zombies: readonly MinimapZombie[],
    localPlayerId: string,
  ): void {
    this.minimap.render({ players, zombies, localPlayerId });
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

    if (meta.graceRemainingSec !== undefined && meta.graceRemainingSec > 0) {
      this.graceBanner.textContent = `PVP GRACE PERIOD: ${Math.ceil(meta.graceRemainingSec)}s`;
      this.graceBanner.classList.remove('is-hidden');
    } else {
      this.graceBanner.classList.add('is-hidden');
    }

    // Co-op Wave & Score HUD pill
    if (meta.wave) {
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
      this.coopPill.classList.add('is-hidden');
      this.bossBarEl.classList.add('is-hidden');
    }

    // Center-bottom downed / spectating alert banner
    if (player.lifeState === 'downed') {
      const bleedSec = Math.max(0, player.bleedoutRemainingSec ?? 0).toFixed(1);
      this.statusBannerEl.textContent = `DOWNED — CRAWL TO TEAMMATE · BLEEDOUT ${bleedSec}s`;
      this.statusBannerEl.className = 'hud-status-banner is-downed';
    } else if (player.lifeState === 'spectating') {
      this.statusBannerEl.textContent = 'SPECTATING — RESPAWNS ON WAVE CLEAR';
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
  }

  showMatchOver(msg: MatchOverMessage, isHost: boolean): void {
    this.isHost = isHost;
    this.statusBannerEl.classList.add('is-hidden');
    this.matchOverEl.replaceChildren();

    const shell = el('section', 'tactical-shell match-over-shell');

    // Header
    const header = el('header', 'shell-header match-over-header');
    const titleStack = el('div', 'brand-stack');
    const modeTag = msg.mode === 'coop' ? 'CO-OP EXTRACTION REPORT' : 'BATTLE ROYALE REPORT';
    titleStack.appendChild(el('span', 'brand-eyebrow', modeTag));

    const titleLabel = msg.victory ? 'VICTORY' : 'FULL TEAM WIPE';
    const titleEl = el(
      'h2',
      `match-over-title ${msg.victory ? 'is-victory' : 'is-wipe'}`,
      titleLabel,
    );
    titleStack.appendChild(titleEl);

    const diffLabel = DIFFICULTY_PRESETS[msg.summary.difficulty].label.toUpperCase();
    const badgeEl = el(
      'div',
      `match-over-badge ${msg.victory ? 'is-victory' : 'is-wipe'}`,
      msg.victory ? 'SQUAD SURVIVED' : 'SQUAD ELIMINATED',
    );
    header.appendChild(titleStack);
    header.appendChild(badgeEl);
    shell.appendChild(header);

    // Summary metrics grid
    const metricsGrid = el('div', 'match-over-metrics');
    const metrics: Array<{ label: string; value: string; accent?: string }> = [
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
    tableHeader.appendChild(el('span', 'panel-label', 'SQUAD PERFORMANCE BREAKDOWN'));
    if (msg.leaderboardUpdated) {
      tableHeader.appendChild(
        el('span', 'host-controls-tag is-host', 'LEADERBOARD UPDATED'),
      );
    }
    tablePanel.appendChild(tableHeader);

    const tableWrap = el('div', 'match-table-wrap');
    const table = el('table', 'match-summary-table');

    const thead = el('thead');
    const headRow = el('tr');
    for (const col of ['Survivor', 'Weapon', 'Kills', 'Damage', 'Revives']) {
      headRow.appendChild(el('th', undefined, col));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = el('tbody');
    const sortedPlayers = [...msg.summary.players].sort((a, b) => {
      if (a.placement !== b.placement) {
        return a.placement - b.placement;
      }
      return b.zombieKills + b.playerKills - (a.zombieKills + a.playerKills);
    });

    for (const p of sortedPlayers) {
      const row = el('tr');
      if (msg.winnerId && p.id === msg.winnerId) {
        row.classList.add('is-winner');
      }

      const survivorTd = el('td', 'match-cell-survivor');
      const nameWrap = el('div', 'match-survivor-wrap');
      nameWrap.appendChild(el('span', 'match-survivor-name', p.nickname));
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

      const killsTotal = p.zombieKills + p.playerKills;
      const killsTd = el('td', 'match-cell-num', killsTotal.toLocaleString('en-US'));
      const dmgTd = el(
        'td',
        'match-cell-num',
        Math.round(p.damageDealt).toLocaleString('en-US'),
      );
      const revivesTd = el('td', 'match-cell-num', String(p.revives));

      row.appendChild(survivorTd);
      row.appendChild(weaponTd);
      row.appendChild(killsTd);
      row.appendChild(dmgTd);
      row.appendChild(revivesTd);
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
    topCenter.appendChild(this.coopPill);
    topCenter.appendChild(this.bossBarEl);
    topCenter.appendChild(this.graceBanner);

    // Top-right tactical minimap
    const minimapBox = el('div', 'hud-minimap');
    minimapBox.id = 'hud-minimap';
    const minimapHeader = el('div', 'hud-minimap-header');
    minimapHeader.appendChild(el('span', 'hud-minimap-label', 'RADAR'));
    minimapHeader.appendChild(el('span', 'hud-minimap-dot'));
    const minimapMount = el('div', 'hud-minimap-mount');
    this.minimap = new Minimap(minimapMount);
    minimapBox.appendChild(minimapHeader);
    minimapBox.appendChild(minimapMount);

    // Center-bottom status alert banner (Downed / Spectating)
    this.statusBannerEl = el('div', 'hud-status-banner is-hidden');

    // Bottom-left vitals card
    const bottomLeft = el('div', 'hud-bottom-left');
    const vitalsCard = el('div', 'hud-vitals-card');

    const vitalsTop = el('div', 'hud-vitals-top');
    const weaponPill = el('div', 'hud-weapon-pill');
    this.weaponSwatch = el('span', 'weapon-swatch');
    this.weaponNameEl = el('span', 'hud-weapon-name', 'Pulse AR');
    this.weaponLvEl = el('span', 'hud-weapon-lv', 'LV 1');
    weaponPill.appendChild(this.weaponSwatch);
    weaponPill.appendChild(this.weaponNameEl);
    weaponPill.appendChild(this.weaponLvEl);

    this.lifeStateBadge = el('span', 'hud-lifestate-badge is-hidden', 'DOWNED');

    vitalsTop.appendChild(weaponPill);
    vitalsTop.appendChild(this.lifeStateBadge);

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

    vitalsCard.appendChild(vitalsTop);
    vitalsCard.appendChild(hpMeter);
    vitalsCard.appendChild(dashMeter);
    bottomLeft.appendChild(vitalsCard);

    // Bottom-right controls legend
    const bottomRight = el('div', 'hud-bottom-right');
    bottomRight.appendChild(
      el(
        'div',
        'hud-controls-legend',
        'WASD Move · Mouse Aim · LMB Fire · Space/Shift Dash',
      ),
    );

    this.hudEl.appendChild(topLeft);
    this.hudEl.appendChild(topCenter);
    this.hudEl.appendChild(minimapBox);
    this.hudEl.appendChild(this.statusBannerEl);
    this.hudEl.appendChild(bottomLeft);
    this.hudEl.appendChild(bottomRight);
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
