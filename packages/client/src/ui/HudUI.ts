import {
  DIFFICULTY_PRESETS,
  MAX_PLAYERS_PER_ROOM,
  STARTER_WEAPONS,
} from '@openoutburst/shared';
import type { Difficulty, GameMode, SnapshotPlayer } from '@openoutburst/shared';

export interface HudCallbacks {
  onRematch?: () => void;
  onLeaveMatch?: () => void;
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

export class HudUI {
  private readonly callbacks: HudCallbacks;
  private readonly hudEl: HTMLElement;

  private roomCode = '';
  private copyTimer: number | null = null;

  // Top-left refs
  private roomBtn!: HTMLButtonElement;
  private modePill!: HTMLElement;
  private pingValEl!: HTMLElement;
  private playersValEl!: HTMLElement;
  private rematchBtn!: HTMLButtonElement;

  // Top-center refs
  private graceBanner!: HTMLElement;

  // Bottom-left refs
  private weaponSwatch!: HTMLElement;
  private weaponNameEl!: HTMLElement;
  private weaponLvEl!: HTMLElement;
  private lifeStateBadge!: HTMLElement;
  private hpTextEl!: HTMLElement;
  private hpFillEl!: HTMLElement;
  private dashTextEl!: HTMLElement;
  private dashFillEl!: HTMLElement;

  constructor(callbacks?: HudCallbacks) {
    this.callbacks = callbacks ?? {};
    this.hudEl = this.resolveContainer('hud-overlay', 'hud-overlay is-hidden');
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
    this.hudEl.classList.remove('is-hidden');
  }

  hide(): void {
    this.hudEl.classList.add('is-hidden');
    this.graceBanner.classList.add('is-hidden');
  }

  setHost(isHost: boolean): void {
    this.rematchBtn.classList.toggle('is-hidden', !isHost);
  }

  update(
    player: SnapshotPlayer,
    meta: { playerCount: number; pingMs: number; graceRemainingSec?: number },
  ): void {
    const clampedPing = Math.max(0, Math.round(meta.pingMs));
    this.pingValEl.textContent = `${clampedPing} ms`;
    this.playersValEl.textContent = `${meta.playerCount}/${MAX_PLAYERS_PER_ROOM}`;

    if (meta.graceRemainingSec !== undefined && meta.graceRemainingSec > 0) {
      this.graceBanner.textContent = `PVP GRACE PERIOD: ${Math.ceil(meta.graceRemainingSec)}s`;
      this.graceBanner.classList.remove('is-hidden');
    } else {
      this.graceBanner.classList.add('is-hidden');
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

    // Top-center grace period banner
    const topCenter = el('div', 'hud-top-center');
    this.graceBanner = el('div', 'hud-grace-banner is-hidden', 'PVP GRACE PERIOD: 20s');
    topCenter.appendChild(this.graceBanner);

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
