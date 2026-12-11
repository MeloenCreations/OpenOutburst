import { DIFFICULTY_PRESETS } from '@openoutburst/shared';
import type {
  BrLeaderboardEntry,
  CoopLeaderboardEntry,
  Difficulty,
} from '@openoutburst/shared';

export type LeaderboardTab = 'coop' | 'br';
type CoopDifficultyFilter = 'all' | Difficulty;

const DIFFICULTY_FILTERS: ReadonlyArray<{ id: CoopDifficultyFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'normal', label: 'Normal' },
  { id: 'hard', label: 'Hard' },
  { id: 'nightmare', label: 'Nightmare' },
];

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

function formatDuration(totalSec: number): string {
  const clamped = Number.isFinite(totalSec) ? Math.max(0, Math.floor(totalSec)) : 0;
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatNumber(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  return safe.toLocaleString('en-US');
}

function isKnownDifficulty(value: unknown): value is Difficulty {
  return value === 'normal' || value === 'hard' || value === 'nightmare';
}

function extractEntries<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) {
    return payload as T[];
  }
  if (typeof payload === 'object' && payload !== null) {
    const record = payload as Record<string, unknown>;
    if (Array.isArray(record.entries)) {
      return record.entries as T[];
    }
    if (Array.isArray(record.rows)) {
      return record.rows as T[];
    }
    if (Array.isArray(record.data)) {
      return record.data as T[];
    }
  }
  throw new Error('Unexpected leaderboard response format');
}

function createRankBadge(rank: number): HTMLElement {
  let rankClass = 'rank-badge';
  if (rank === 1) {
    rankClass += ' rank-gold';
  } else if (rank === 2) {
    rankClass += ' rank-silver';
  } else if (rank === 3) {
    rankClass += ' rank-bronze';
  }
  return el('span', rankClass, String(rank));
}

export class LeaderboardModal {
  private readonly overlayEl: HTMLElement;

  private activeTab: LeaderboardTab = 'coop';
  private coopDifficulty: CoopDifficultyFilter = 'all';
  private opened = false;
  private requestSeq = 0;
  private abortController: AbortController | null = null;

  private coopTabBtn!: HTMLButtonElement;
  private brTabBtn!: HTMLButtonElement;
  private difficultyBarEl!: HTMLElement;
  private readonly difficultyBtns = new Map<CoopDifficultyFilter, HTMLButtonElement>();
  private refreshBtn!: HTMLButtonElement;
  private panelTitleEl!: HTMLElement;
  private statusTextEl!: HTMLElement;
  private bodyEl!: HTMLElement;

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape' && this.opened) {
      event.preventDefault();
      this.close();
    }
  };

  constructor() {
    this.overlayEl = this.resolveContainer(
      'leaderboard-overlay',
      'screen-overlay leaderboard-overlay is-hidden',
    );
    this.overlayEl.classList.add('leaderboard-overlay');

    this.overlayEl.addEventListener('click', (event) => {
      if (event.target === this.overlayEl) {
        this.close();
      }
    });

    this.buildDom();
    this.syncControlsUI();
  }

  get isOpen(): boolean {
    return this.opened;
  }

  open(initialTab?: 'coop' | 'br'): void {
    if (initialTab === 'coop' || initialTab === 'br') {
      this.activeTab = initialTab;
    }

    if (!this.opened) {
      this.opened = true;
      window.addEventListener('keydown', this.handleKeyDown);
    }

    this.overlayEl.classList.remove('is-hidden');
    this.syncControlsUI();
    void this.fetchAndRender();
  }

  close(): void {
    if (!this.opened && this.overlayEl.classList.contains('is-hidden')) {
      return;
    }

    this.opened = false;
    this.abortInFlight();
    window.removeEventListener('keydown', this.handleKeyDown);
    this.overlayEl.classList.add('is-hidden');
  }

  private resolveContainer(id: string, defaultClass: string): HTMLElement {
    const existing = document.getElementById(id);
    if (existing) {
      return existing;
    }
    const created = el('div', defaultClass);
    created.id = id;
    created.setAttribute('role', 'dialog');
    created.setAttribute('aria-modal', 'true');
    created.setAttribute('aria-label', 'Leaderboards');
    document.body.appendChild(created);
    return created;
  }

  private buildDom(): void {
    this.overlayEl.replaceChildren();

    const shell = el('section', 'tactical-shell leaderboard-shell');

    // Header
    const header = el('header', 'shell-header leaderboard-header');
    const brandStack = el('div', 'brand-stack');
    brandStack.appendChild(el('span', 'brand-eyebrow', 'GLOBAL COMBAT ARCHIVE'));
    brandStack.appendChild(el('h2', 'brand-title leaderboard-title', 'LEADERBOARDS'));

    const closeBtn = el('button', 'ui-btn ui-btn-compact ui-btn-leave', 'Close');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close leaderboards');
    closeBtn.addEventListener('click', () => {
      this.close();
    });

    header.appendChild(brandStack);
    header.appendChild(closeBtn);
    shell.appendChild(header);

    // Controls row: Tabs + Difficulty filter pills + Refresh
    const controlsRow = el('div', 'leaderboard-controls-row');

    const tabsGroup = el('div', 'segmented-group leaderboard-tabs');
    tabsGroup.setAttribute('role', 'tablist');

    this.coopTabBtn = el('button', 'seg-btn', 'Co-op High Scores');
    this.coopTabBtn.type = 'button';
    this.coopTabBtn.setAttribute('role', 'tab');
    this.coopTabBtn.addEventListener('click', () => {
      this.setTab('coop');
    });

    this.brTabBtn = el('button', 'seg-btn', 'Battle Royale Top Survivors');
    this.brTabBtn.type = 'button';
    this.brTabBtn.setAttribute('role', 'tab');
    this.brTabBtn.addEventListener('click', () => {
      this.setTab('br');
    });

    tabsGroup.appendChild(this.coopTabBtn);
    tabsGroup.appendChild(this.brTabBtn);

    const toolsCluster = el('div', 'leaderboard-tools');

    this.difficultyBarEl = el('div', 'leaderboard-diff-pills');
    this.difficultyBarEl.setAttribute('aria-label', 'Filter Co-op scores by difficulty');
    for (const filter of DIFFICULTY_FILTERS) {
      const btn = el('button', 'diff-pill-btn', filter.label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        this.setDifficulty(filter.id);
      });
      this.difficultyBtns.set(filter.id, btn);
      this.difficultyBarEl.appendChild(btn);
    }

    this.refreshBtn = el('button', 'ui-btn ui-btn-compact ui-btn-cyan', 'Refresh');
    this.refreshBtn.type = 'button';
    this.refreshBtn.addEventListener('click', () => {
      void this.fetchAndRender();
    });

    toolsCluster.appendChild(this.difficultyBarEl);
    toolsCluster.appendChild(this.refreshBtn);

    controlsRow.appendChild(tabsGroup);
    controlsRow.appendChild(toolsCluster);
    shell.appendChild(controlsRow);

    // Table panel
    const panel = el('div', 'tactical-panel leaderboard-panel');
    const panelHeader = el('div', 'panel-header-row');
    this.panelTitleEl = el('span', 'panel-label', 'CO-OP HIGH SCORES');
    this.statusTextEl = el('span', 'host-controls-tag', 'TOP 25');
    panelHeader.appendChild(this.panelTitleEl);
    panelHeader.appendChild(this.statusTextEl);

    this.bodyEl = el('div', 'leaderboard-body');

    panel.appendChild(panelHeader);
    panel.appendChild(this.bodyEl);
    shell.appendChild(panel);

    this.overlayEl.appendChild(shell);
  }

  private syncControlsUI(): void {
    const isCoop = this.activeTab === 'coop';

    this.coopTabBtn.classList.toggle('is-active', isCoop);
    this.coopTabBtn.setAttribute('aria-selected', String(isCoop));
    this.brTabBtn.classList.toggle('is-active', !isCoop);
    this.brTabBtn.setAttribute('aria-selected', String(!isCoop));

    this.difficultyBarEl.classList.toggle('is-hidden', !isCoop);
    for (const filter of DIFFICULTY_FILTERS) {
      const btn = this.difficultyBtns.get(filter.id);
      if (btn) {
        btn.classList.toggle('is-active', this.coopDifficulty === filter.id);
      }
    }

    this.panelTitleEl.textContent = isCoop
      ? 'CO-OP HIGH SCORES'
      : 'BATTLE ROYALE TOP SURVIVORS';
  }

  private setTab(tab: LeaderboardTab): void {
    if (this.activeTab === tab) {
      return;
    }
    this.activeTab = tab;
    this.syncControlsUI();
    void this.fetchAndRender();
  }

  private setDifficulty(diff: CoopDifficultyFilter): void {
    if (this.coopDifficulty === diff) {
      return;
    }
    this.coopDifficulty = diff;
    this.syncControlsUI();
    if (this.activeTab === 'coop') {
      void this.fetchAndRender();
    }
  }

  private abortInFlight(): void {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
  }

  private async fetchAndRender(): Promise<void> {
    this.abortInFlight();
    const seq = ++this.requestSeq;
    const tab = this.activeTab;
    const diff = this.coopDifficulty;
    const controller = new AbortController();
    this.abortController = controller;

    this.renderLoading();
    this.refreshBtn.disabled = true;

    const url =
      tab === 'coop'
        ? `/api/leaderboard/coop?difficulty=${encodeURIComponent(diff)}&limit=25`
        : '/api/leaderboard/br?limit=25';

    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        throw new Error(`Server returned HTTP ${response.status}`);
      }

      const payload: unknown = await response.json();
      if (seq !== this.requestSeq || !this.opened) {
        return;
      }

      if (tab === 'coop') {
        const entries = extractEntries<CoopLeaderboardEntry>(payload);
        this.renderCoopTable(entries);
      } else {
        const entries = extractEntries<BrLeaderboardEntry>(payload);
        this.renderBrTable(entries);
      }
    } catch (error: unknown) {
      if (controller.signal.aborted || seq !== this.requestSeq || !this.opened) {
        return;
      }
      const message =
        error instanceof Error && error.message.length > 0
          ? error.message
          : 'Unable to reach leaderboard service.';
      this.renderError(message);
    } finally {
      if (seq === this.requestSeq) {
        this.abortController = null;
        this.refreshBtn.disabled = false;
      }
    }
  }

  private renderLoading(): void {
    this.statusTextEl.textContent = 'SYNCING...';
    const box = el('div', 'leaderboard-state-box');
    const spinner = el('span', 'leaderboard-spinner');
    spinner.setAttribute('aria-hidden', 'true');
    const label = el('span', 'leaderboard-state-text', 'Loading combat records...');
    box.appendChild(spinner);
    box.appendChild(label);
    this.bodyEl.replaceChildren(box);
  }

  private renderEmpty(): void {
    this.statusTextEl.textContent = '0 ENTRIES';
    const box = el('div', 'leaderboard-state-box');
    box.appendChild(
      el(
        'span',
        'leaderboard-state-text',
        'No recorded runs yet — play a match to claim #1!',
      ),
    );
    this.bodyEl.replaceChildren(box);
  }

  private renderError(detail: string): void {
    this.statusTextEl.textContent = 'OFFLINE';
    const box = el('div', 'leaderboard-state-box is-error');
    box.appendChild(
      el(
        'span',
        'leaderboard-state-title',
        'Failed to load leaderboard standings.',
      ),
    );
    box.appendChild(el('span', 'leaderboard-state-sub', detail));
    const retryBtn = el('button', 'ui-btn ui-btn-compact ui-btn-cyan', 'Retry');
    retryBtn.type = 'button';
    retryBtn.addEventListener('click', () => {
      void this.fetchAndRender();
    });
    box.appendChild(retryBtn);
    this.bodyEl.replaceChildren(box);
  }

  private renderCoopTable(entries: readonly CoopLeaderboardEntry[]): void {
    if (entries.length === 0) {
      this.renderEmpty();
      return;
    }

    this.statusTextEl.textContent = `TOP ${entries.length}`;

    const wrap = el('div', 'leaderboard-table-wrap');
    const table = el('table', 'match-summary-table leaderboard-table');

    const thead = el('thead');
    const headRow = el('tr');
    for (const heading of ['#', 'Squad', 'Wave', 'Score', 'Difficulty', 'Time']) {
      headRow.appendChild(el('th', undefined, heading));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = el('tbody');
    for (const [index, entry] of entries.entries()) {
      const rank = index + 1;
      const row = el('tr');
      if (rank <= 3) {
        row.classList.add(`is-rank-${rank}`);
      }

      const rankTd = el('td', 'leaderboard-cell-rank');
      rankTd.appendChild(createRankBadge(rank));

      const teamNames = Array.isArray(entry.teamNames)
        ? entry.teamNames.filter((n) => typeof n === 'string' && n.trim().length > 0)
        : [];
      const squadLabel =
        teamNames.length > 0
          ? teamNames.join(', ')
          : `${Math.max(1, entry.playerCount || 1)} Survivor`;
      const squadTd = el('td', 'leaderboard-cell-squad');
      squadTd.appendChild(el('span', 'leaderboard-squad-names', squadLabel));

      const waveTd = el('td', 'match-cell-num', `Wave ${Math.max(1, Math.round(entry.waveReached))}`);
      const scoreTd = el('td', 'match-cell-num leaderboard-cell-score', formatNumber(entry.score));

      const diffValid = isKnownDifficulty(entry.difficulty);
      const diffLabel = diffValid
        ? DIFFICULTY_PRESETS[entry.difficulty].label
        : String(entry.difficulty ?? 'Normal');
      const diffClass = diffValid ? `diff-badge is-${entry.difficulty}` : 'diff-badge';
      const diffTd = el('td');
      diffTd.appendChild(el('span', diffClass, diffLabel));

      const timeTd = el('td', 'match-cell-num', formatDuration(entry.durationSec));

      row.appendChild(rankTd);
      row.appendChild(squadTd);
      row.appendChild(waveTd);
      row.appendChild(scoreTd);
      row.appendChild(diffTd);
      row.appendChild(timeTd);
      tbody.appendChild(row);
    }

    table.appendChild(tbody);
    wrap.appendChild(table);
    this.bodyEl.replaceChildren(wrap);
  }

  private renderBrTable(entries: readonly BrLeaderboardEntry[]): void {
    if (entries.length === 0) {
      this.renderEmpty();
      return;
    }

    this.statusTextEl.textContent = `TOP ${entries.length}`;

    const wrap = el('div', 'leaderboard-table-wrap');
    const table = el('table', 'match-summary-table leaderboard-table');

    const thead = el('thead');
    const headRow = el('tr');
    for (const heading of [
      '#',
      'Survivor',
      'Wins',
      'Matches',
      'PvP Kills',
      'Zombies',
      'Best Place',
    ]) {
      headRow.appendChild(el('th', undefined, heading));
    }
    thead.appendChild(headRow);
    table.appendChild(thead);

    const tbody = el('tbody');
    for (const [index, entry] of entries.entries()) {
      const rank = index + 1;
      const row = el('tr');
      if (rank <= 3) {
        row.classList.add(`is-rank-${rank}`);
      }

      const rankTd = el('td', 'leaderboard-cell-rank');
      rankTd.appendChild(createRankBadge(rank));

      const survivorName =
        typeof entry.nickname === 'string' && entry.nickname.trim().length > 0
          ? entry.nickname
          : 'Survivor';
      const survivorTd = el('td', 'match-cell-survivor');
      survivorTd.appendChild(el('span', 'match-survivor-name', survivorName));

      const winsTd = el('td', 'match-cell-num leaderboard-cell-wins', formatNumber(entry.wins));
      const matchesTd = el('td', 'match-cell-num', formatNumber(entry.matchesPlayed));
      const pvpTd = el('td', 'match-cell-num', formatNumber(entry.playerKills));
      const zombiesTd = el('td', 'match-cell-num', formatNumber(entry.zombieKills));

      const bestPlace =
        Number.isFinite(entry.bestPlacement) && entry.bestPlacement >= 1
          ? Math.round(entry.bestPlacement)
          : 1;
      const bestTd = el(
        'td',
        `match-cell-place${bestPlace === 1 ? ' is-first' : ''}`,
        `#${bestPlace}`,
      );

      row.appendChild(rankTd);
      row.appendChild(survivorTd);
      row.appendChild(winsTd);
      row.appendChild(matchesTd);
      row.appendChild(pvpTd);
      row.appendChild(zombiesTd);
      row.appendChild(bestTd);
      tbody.appendChild(row);
    }

    table.appendChild(tbody);
    wrap.appendChild(table);
    this.bodyEl.replaceChildren(wrap);
  }
}
