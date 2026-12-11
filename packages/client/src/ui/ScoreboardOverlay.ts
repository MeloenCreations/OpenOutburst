import { STARTER_WEAPONS, isWeaponId } from '@openoutburst/shared';
import type { GameMode, PlayerLifeState, SnapshotPlayer } from '@openoutburst/shared';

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

function lifeStateRank(lifeState: PlayerLifeState): number {
  switch (lifeState) {
    case 'alive':
      return 0;
    case 'downed':
      return 1;
    case 'spectating':
      return 2;
  }
}

function formatLifeStatus(lifeState: PlayerLifeState): { label: string; className: string } {
  switch (lifeState) {
    case 'alive':
      return { label: 'ALIVE', className: 'scoreboard-status is-alive' };
    case 'downed':
      return { label: 'DOWNED', className: 'scoreboard-status is-downed' };
    case 'spectating':
      return { label: 'OUT', className: 'scoreboard-status is-out' };
  }
}

function resolveWeaponDisplay(player: SnapshotPlayer): { name: string; evolved: boolean } {
  if (isWeaponId(player.weaponId)) {
    const def = STARTER_WEAPONS[player.weaponId];
    if (player.evolvedWeaponId) {
      return { name: def.evolution.name, evolved: true };
    }
    return { name: def.name, evolved: false };
  }
  return {
    name: player.evolvedWeaponId ?? String(player.weaponId),
    evolved: Boolean(player.evolvedWeaponId),
  };
}

export class ScoreboardOverlay {
  private readonly overlayEl: HTMLElement;
  private visible = false;

  private modeBadgeEl!: HTMLElement;
  private roomBadgeEl!: HTMLElement;
  private aliveCountEl!: HTMLElement;
  private tableHeadRowEl!: HTMLTableRowElement;
  private tableBodyEl!: HTMLTableSectionElement;

  constructor() {
    this.overlayEl = this.resolveContainer(
      'scoreboard-overlay',
      'scoreboard-overlay is-hidden',
    );
    this.overlayEl.classList.add('scoreboard-overlay');

    this.buildDom();
  }

  show(): void {
    if (this.visible) {
      return;
    }
    this.visible = true;
    this.overlayEl.classList.remove('is-hidden');
    this.overlayEl.setAttribute('aria-hidden', 'false');
  }

  hide(): void {
    if (!this.visible && this.overlayEl.classList.contains('is-hidden')) {
      return;
    }
    this.visible = false;
    this.overlayEl.classList.add('is-hidden');
    this.overlayEl.setAttribute('aria-hidden', 'true');
  }

  isVisible(): boolean {
    return this.visible;
  }

  update(
    players: readonly SnapshotPlayer[],
    localPlayerId: string,
    mode: GameMode,
    roomCode: string,
  ): void {
    const isBr = mode === 'br';
    this.modeBadgeEl.textContent = isBr ? 'BATTLE ROYALE' : 'CO-OP SURVIVAL';
    this.modeBadgeEl.classList.toggle('is-br', isBr);
    this.roomBadgeEl.textContent = roomCode ? `ROOM ${roomCode.toUpperCase()}` : 'LIVE MATCH';

    const aliveTotal = players.filter((p) => p.lifeState === 'alive').length;
    this.aliveCountEl.textContent = `${aliveTotal} / ${players.length} ALIVE`;

    const headers = isBr
      ? ['CALLSIGN', 'WEAPON', 'LVL', 'STATUS', 'ZOMBIES', 'PVPS']
      : ['CALLSIGN', 'WEAPON', 'LVL', 'STATUS', 'ZOMBIES'];

    const headCells: HTMLTableCellElement[] = [];
    for (const heading of headers) {
      const th = el('th', undefined, heading);
      if (heading === 'LVL' || heading === 'ZOMBIES' || heading === 'PVPS') {
        th.classList.add('is-num');
      }
      headCells.push(th);
    }
    this.tableHeadRowEl.replaceChildren(...headCells);

    const sorted = [...players].sort((a, b) => {
      const stateDiff = lifeStateRank(a.lifeState) - lifeStateRank(b.lifeState);
      if (stateDiff !== 0) {
        return stateDiff;
      }
      if (isBr) {
        const pvpDiff = b.playerKills - a.playerKills;
        if (pvpDiff !== 0) {
          return pvpDiff;
        }
      }
      const killDiff = b.kills - a.kills;
      if (killDiff !== 0) {
        return killDiff;
      }
      const lvlDiff = b.level - a.level;
      if (lvlDiff !== 0) {
        return lvlDiff;
      }
      return a.nickname.localeCompare(b.nickname);
    });

    const rows: HTMLTableRowElement[] = [];
    for (const player of sorted) {
      const isYou = player.id === localPlayerId;
      const tr = el('tr');
      if (isYou) {
        tr.classList.add('scoreboard-you-row');
      }
      if (player.lifeState === 'spectating') {
        tr.classList.add('is-eliminated');
      }

      // CALLSIGN
      const callsignTd = el('td', 'scoreboard-cell-callsign');
      const callsignWrap = el('div', 'scoreboard-callsign-wrap');
      callsignWrap.appendChild(
        el('span', 'scoreboard-player-name', player.nickname || 'Survivor'),
      );
      if (isYou) {
        callsignWrap.appendChild(el('span', 'mini-badge badge-you', 'YOU'));
      }
      if (player.isBot) {
        callsignWrap.appendChild(el('span', 'mini-badge badge-bot', 'BOT'));
      }
      callsignTd.appendChild(callsignWrap);

      // WEAPON
      const weaponTd = el('td', 'scoreboard-cell-weapon');
      const weaponWrap = el('div', 'scoreboard-weapon-wrap');
      const weaponInfo = resolveWeaponDisplay(player);
      weaponWrap.appendChild(el('span', 'scoreboard-weapon-name', weaponInfo.name));
      if (weaponInfo.evolved) {
        weaponWrap.appendChild(el('span', 'scoreboard-evo-pill', 'EVO'));
      }
      weaponTd.appendChild(weaponWrap);

      // LVL
      const lvlTd = el('td', 'scoreboard-cell-num', String(Math.max(1, Math.round(player.level))));

      // STATUS
      const statusTd = el('td', 'scoreboard-cell-status');
      const statusMeta = formatLifeStatus(player.lifeState);
      statusTd.appendChild(el('span', statusMeta.className, statusMeta.label));

      // ZOMBIES
      const zombiesTd = el(
        'td',
        'scoreboard-cell-num',
        String(Math.max(0, Math.round(player.kills))),
      );

      tr.appendChild(callsignTd);
      tr.appendChild(weaponTd);
      tr.appendChild(lvlTd);
      tr.appendChild(statusTd);
      tr.appendChild(zombiesTd);

      if (isBr) {
        const pvpTd = el(
          'td',
          'scoreboard-cell-num scoreboard-cell-pvp',
          String(Math.max(0, Math.round(player.playerKills))),
        );
        tr.appendChild(pvpTd);
      }

      rows.push(tr);
    }

    this.tableBodyEl.replaceChildren(...rows);
  }

  private resolveContainer(id: string, defaultClass: string): HTMLElement {
    const existing = document.getElementById(id);
    if (existing) {
      return existing;
    }
    const created = el('div', defaultClass);
    created.id = id;
    created.setAttribute('aria-hidden', 'true');
    document.body.appendChild(created);
    return created;
  }

  private buildDom(): void {
    this.overlayEl.replaceChildren();

    const panel = el('section', 'scoreboard-panel');

    const header = el('header', 'scoreboard-header');
    const leftMeta = el('div', 'scoreboard-header-left');
    this.modeBadgeEl = el('span', 'scoreboard-mode-badge', 'CO-OP SURVIVAL');
    this.roomBadgeEl = el('span', 'scoreboard-room-badge', 'LIVE MATCH');
    leftMeta.appendChild(this.modeBadgeEl);
    leftMeta.appendChild(this.roomBadgeEl);

    const rightMeta = el('div', 'scoreboard-header-right');
    this.aliveCountEl = el('span', 'scoreboard-alive-badge', '0 / 0 ALIVE');
    const hint = el('span', 'scoreboard-hint', 'HOLD TAB');
    rightMeta.appendChild(this.aliveCountEl);
    rightMeta.appendChild(hint);

    header.appendChild(leftMeta);
    header.appendChild(rightMeta);
    panel.appendChild(header);

    const tableWrap = el('div', 'scoreboard-table-wrap');
    const table = el('table', 'scoreboard-table');

    const thead = el('thead');
    this.tableHeadRowEl = el('tr');
    thead.appendChild(this.tableHeadRowEl);

    this.tableBodyEl = el('tbody');

    table.appendChild(thead);
    table.appendChild(this.tableBodyEl);
    tableWrap.appendChild(table);
    panel.appendChild(tableWrap);

    this.overlayEl.appendChild(panel);
  }
}
