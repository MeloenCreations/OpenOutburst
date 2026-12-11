import {
  DIFFICULTY_PRESETS,
  MAX_NICKNAME_LENGTH,
  MAX_PLAYERS_PER_ROOM,
  ROOM_CODE_LENGTH,
  STARTER_WEAPONS,
  STARTER_WEAPON_IDS,
  isWeaponId,
  normalizeRoomCode,
  sanitizeNickname,
} from '@openoutburst/shared';
import type {
  Difficulty,
  GameMode,
  LobbyUpdateMessage,
  RoomStateMessage,
  WeaponId,
} from '@openoutburst/shared';

export interface LobbyCallbacks {
  onCreateRoom: (payload: {
    nickname: string;
    mode: GameMode;
    difficulty: Difficulty;
    botCount: number;
    weaponId: WeaponId;
  }) => void;
  onJoinRoom: (payload: {
    roomCode: string;
    nickname: string;
    weaponId: WeaponId;
  }) => void;
  onLobbyUpdate: (payload: Omit<LobbyUpdateMessage, 'type'>) => void;
  onStartMatch: () => void;
  onLeaveLobby: () => void;
  onOpenLeaderboards?: () => void;
}

const STORAGE_NICKNAME_KEY = 'openoutburst_nickname';
const STORAGE_WEAPON_KEY = 'openoutburst_weapon';
const DIFFICULTIES: readonly Difficulty[] = ['normal', 'hard', 'nightmare'];

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

function toHexColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function formatWeaponStats(weaponId: WeaponId): string {
  const def = STARTER_WEAPONS[weaponId];
  const dmgText =
    def.base.pellets > 1 ? `${def.base.damage}×${def.base.pellets}` : `${def.base.damage}`;
  return `${dmgText} DMG · ${def.base.fireRate}/s ROF · ${def.base.range} RNG`;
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

export class LobbyUI {
  private readonly callbacks: LobbyCallbacks;
  private readonly landingEl: HTMLElement;
  private readonly lobbyEl: HTMLElement;
  private readonly toastEl: HTMLElement;

  private selectedWeaponId: WeaponId;
  private connected = false;
  private lastRoomState: RoomStateMessage | null = null;
  private errorTimer: number | null = null;
  private copyCodeTimer: number | null = null;
  private copyLinkTimer: number | null = null;

  // Landing refs
  private landingStatusPill!: HTMLElement;
  private nicknameInput!: HTMLInputElement;
  private roomCodeInput!: HTMLInputElement;
  private readonly landingWeaponCards = new Map<WeaponId, HTMLButtonElement>();

  // Lobby refs
  private lobbyStatusPill!: HTMLElement;
  private roomCodeBadge!: HTMLElement;
  private copyCodeBtn!: HTMLButtonElement;
  private copyLinkBtn!: HTMLButtonElement;
  private hostControlsTag!: HTMLElement;
  private modeCoopBtn!: HTMLButtonElement;
  private modeBrBtn!: HTMLButtonElement;
  private readonly difficultyBtns = new Map<Difficulty, HTMLButtonElement>();
  private botControlGroup!: HTMLElement;
  private botCountVal!: HTMLElement;
  private botSlider!: HTMLInputElement;
  private readonly lobbyWeaponCards = new Map<WeaponId, HTMLButtonElement>();
  private rosterCountBadge!: HTMLElement;
  private rosterList!: HTMLUListElement;
  private waitingHostNote!: HTMLElement;
  private readyBtn!: HTMLButtonElement;
  private startMatchBtn!: HTMLButtonElement;

  // Toast refs
  private toastTextEl!: HTMLElement;

  constructor(callbacks: LobbyCallbacks) {
    this.callbacks = callbacks;

    const storedWeapon = readStorage(STORAGE_WEAPON_KEY);
    this.selectedWeaponId = isWeaponId(storedWeapon) ? storedWeapon : 'pulse_ar';

    this.landingEl = this.resolveContainer('landing-overlay', 'screen-overlay is-hidden');
    this.lobbyEl = this.resolveContainer('lobby-overlay', 'screen-overlay is-hidden');
    this.toastEl = this.resolveContainer('toast-error', 'toast-error is-hidden');

    this.buildToast();
    this.buildLanding();
    this.buildLobby();
    this.syncWeaponSelectionUI();
    this.setConnectionStatus(false);
  }

  showLanding(initialRoomCode?: string): void {
    this.lastRoomState = null;
    this.lobbyEl.classList.add('is-hidden');
    this.landingEl.classList.remove('is-hidden');

    if (initialRoomCode !== undefined) {
      this.roomCodeInput.value = normalizeRoomCode(initialRoomCode);
    }
    this.syncWeaponSelectionUI();
  }

  showLobby(state: RoomStateMessage): void {
    this.lastRoomState = state;
    this.landingEl.classList.add('is-hidden');
    this.lobbyEl.classList.remove('is-hidden');

    const localPlayer = state.players.find((p) => p.id === state.localPlayerId);
    if (localPlayer && isWeaponId(localPlayer.weaponId)) {
      this.selectedWeaponId = localPlayer.weaponId;
      writeStorage(STORAGE_WEAPON_KEY, this.selectedWeaponId);
    }
    this.syncWeaponSelectionUI();

    const isHost = state.hostId === state.localPlayerId;
    this.roomCodeBadge.textContent = state.roomCode;

    // Host controls
    this.hostControlsTag.textContent = isHost ? 'HOST CONTROLS' : 'HOST CONTROLS · READ-ONLY';
    this.hostControlsTag.classList.toggle('is-host', isHost);

    this.modeCoopBtn.classList.toggle('is-active', state.settings.mode === 'coop');
    this.modeBrBtn.classList.toggle('is-active', state.settings.mode === 'br');
    this.modeCoopBtn.disabled = !isHost;
    this.modeBrBtn.disabled = !isHost;

    for (const diff of DIFFICULTIES) {
      const btn = this.difficultyBtns.get(diff);
      if (btn) {
        btn.classList.toggle('is-active', state.settings.difficulty === diff);
        btn.disabled = !isHost;
      }
    }

    const isBr = state.settings.mode === 'br';
    this.botControlGroup.classList.toggle('is-hidden', !isBr);
    const botCount = Math.max(0, Math.min(MAX_PLAYERS_PER_ROOM - 1, state.settings.botCount));
    this.botSlider.value = String(botCount);
    this.botSlider.disabled = !isHost || !isBr;
    this.botCountVal.textContent = `${botCount} ${botCount === 1 ? 'BOT' : 'BOTS'}`;

    // Roster
    this.rosterCountBadge.textContent = `${state.players.length}/${MAX_PLAYERS_PER_ROOM}`;
    this.rosterList.replaceChildren();

    for (const player of state.players) {
      const item = el('li', 'roster-item');
      if (player.id === state.localPlayerId) {
        item.classList.add('is-local');
      }

      const infoCol = el('div', 'roster-player-info');
      const nameRow = el('div', 'roster-name-row');
      const nameEl = el('span', 'roster-name', player.nickname);
      nameRow.appendChild(nameEl);

      if (player.id === state.localPlayerId) {
        nameRow.appendChild(el('span', 'mini-badge badge-you', 'YOU'));
      }
      if (player.isHost) {
        nameRow.appendChild(el('span', 'mini-badge badge-host', 'HOST'));
      }
      if (player.isBot) {
        nameRow.appendChild(el('span', 'mini-badge badge-bot', 'BOT'));
      }

      const weaponRow = el('div', 'roster-weapon-row');
      const weaponDef = STARTER_WEAPONS[player.weaponId];
      const dot = el('span', 'weapon-swatch');
      dot.style.color = toHexColor(weaponDef.base.color);
      dot.style.backgroundColor = toHexColor(weaponDef.base.color);
      weaponRow.appendChild(dot);
      weaponRow.appendChild(el('span', undefined, weaponDef.name));

      infoCol.appendChild(nameRow);
      infoCol.appendChild(weaponRow);

      const readyPill = el(
        'span',
        `ready-pill ${player.ready ? 'is-ready' : 'is-waiting'}`,
        player.ready ? 'READY' : 'WAITING',
      );

      item.appendChild(infoCol);
      item.appendChild(readyPill);
      this.rosterList.appendChild(item);
    }

    // Footer buttons
    const isReady = localPlayer?.ready ?? false;
    this.readyBtn.textContent = isReady ? 'Unready' : 'Ready Up';
    this.readyBtn.classList.toggle('is-ready', isReady);

    this.startMatchBtn.classList.toggle('is-hidden', !isHost);
    this.waitingHostNote.classList.toggle('is-hidden', isHost);
  }

  hideAll(): void {
    this.landingEl.classList.add('is-hidden');
    this.lobbyEl.classList.add('is-hidden');
  }

  setConnectionStatus(connected: boolean): void {
    this.connected = connected;
    const pills = [this.landingStatusPill, this.lobbyStatusPill];
    for (const pill of pills) {
      pill.textContent = this.connected ? 'ONLINE' : 'CONNECTING...';
      pill.classList.toggle('online', this.connected);
      pill.classList.toggle('connecting', !this.connected);
    }
  }

  showError(message: string): void {
    this.toastTextEl.textContent = message;
    this.toastEl.classList.remove('is-hidden');

    if (this.errorTimer !== null) {
      window.clearTimeout(this.errorTimer);
    }
    this.errorTimer = window.setTimeout(() => {
      this.toastEl.classList.add('is-hidden');
      this.errorTimer = null;
    }, 5000);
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

  private buildToast(): void {
    this.toastEl.replaceChildren();
    const tag = el('span', 'toast-error-tag', 'ERROR');
    this.toastTextEl = el('span', 'toast-error-text');
    const closeBtn = el('button', 'toast-error-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Dismiss error');
    closeBtn.addEventListener('click', () => {
      this.toastEl.classList.add('is-hidden');
      if (this.errorTimer !== null) {
        window.clearTimeout(this.errorTimer);
        this.errorTimer = null;
      }
    });

    this.toastEl.appendChild(tag);
    this.toastEl.appendChild(this.toastTextEl);
    this.toastEl.appendChild(closeBtn);
  }

  private buildLanding(): void {
    this.landingEl.replaceChildren();
    const shell = el('section', 'tactical-shell landing-shell');

    // Header
    const header = el('header', 'shell-header');
    const brandStack = el('div', 'brand-stack');
    brandStack.appendChild(el('span', 'brand-eyebrow', 'TACTICAL SURVIVAL ARENA'));
    brandStack.appendChild(el('h1', 'brand-title', 'OPENOUTBURST'));
    brandStack.appendChild(
      el('p', 'brand-subtitle', 'CO-OP HIGH-SCORE // BATTLE ROYALE PvPvE'),
    );

    const landingRight = el('div', 'header-right-cluster');
    const leaderboardsBtn = el('button', 'ui-btn ui-btn-compact ui-btn-amber', 'Leaderboards');
    leaderboardsBtn.type = 'button';
    leaderboardsBtn.addEventListener('click', () => {
      this.callbacks.onOpenLeaderboards?.();
    });

    this.landingStatusPill = el('div', 'status-pill connecting', 'CONNECTING...');
    landingRight.appendChild(leaderboardsBtn);
    landingRight.appendChild(this.landingStatusPill);

    header.appendChild(brandStack);
    header.appendChild(landingRight);
    shell.appendChild(header);

    // Callsign panel
    const identityPanel = el('div', 'tactical-panel');
    const nickLabelRow = el('div', 'panel-header-row');
    const nickLabel = el('label', 'panel-label', 'SURVIVOR CALLSIGN');
    nickLabel.setAttribute('for', 'landing-nickname');
    nickLabelRow.appendChild(nickLabel);
    nickLabelRow.appendChild(el('span', 'panel-label', `MAX ${MAX_NICKNAME_LENGTH} CHARS`));

    this.nicknameInput = el('input', 'tactical-input');
    this.nicknameInput.id = 'landing-nickname';
    this.nicknameInput.type = 'text';
    this.nicknameInput.maxLength = MAX_NICKNAME_LENGTH;
    this.nicknameInput.placeholder = 'Survivor';
    this.nicknameInput.setAttribute('autocomplete', 'nickname');
    this.nicknameInput.value = readStorage(STORAGE_NICKNAME_KEY) ?? '';
    this.nicknameInput.addEventListener('input', () => {
      writeStorage(STORAGE_NICKNAME_KEY, this.nicknameInput.value.slice(0, MAX_NICKNAME_LENGTH));
    });

    identityPanel.appendChild(nickLabelRow);
    identityPanel.appendChild(this.nicknameInput);
    shell.appendChild(identityPanel);

    // Starter weapon panel
    const weaponPanel = el('div', 'tactical-panel');
    const weaponHeader = el('div', 'panel-header-row');
    weaponHeader.appendChild(el('span', 'panel-label', 'STARTER WEAPON'));
    weaponPanel.appendChild(weaponHeader);

    const weaponGrid = el('div', 'weapon-grid');
    for (const weaponId of STARTER_WEAPON_IDS) {
      const card = this.createWeaponCard(weaponId, false);
      this.landingWeaponCards.set(weaponId, card);
      weaponGrid.appendChild(card);
    }
    weaponPanel.appendChild(weaponGrid);
    shell.appendChild(weaponPanel);

    // Action cards
    const actions = el('div', 'action-cards');

    // Create Room card
    const createCard = el('div', 'action-card');
    const createText = el('div', 'field-row');
    createText.appendChild(el('h2', 'action-card-title', 'CREATE ROOM'));
    createText.appendChild(
      el(
        'p',
        'action-card-desc',
        'Deploy a Co-op Normal squad room. Switch to Battle Royale, Hard/Nightmare, or add bots inside the lobby.',
      ),
    );
    const createBtn = el('button', 'ui-btn ui-btn-cyan', 'Create Room');
    createBtn.type = 'button';
    createBtn.addEventListener('click', () => {
      const nickname = this.commitNickname();
      this.callbacks.onCreateRoom({
        nickname,
        mode: 'coop',
        difficulty: 'normal',
        botCount: 0,
        weaponId: this.selectedWeaponId,
      });
    });
    createCard.appendChild(createText);
    createCard.appendChild(createBtn);

    // Join Room card
    const joinCard = el('div', 'action-card');
    const joinText = el('div', 'field-row');
    joinText.appendChild(el('h2', 'action-card-title', 'JOIN ROOM'));
    joinText.appendChild(
      el(
        'p',
        'action-card-desc',
        'Enter a 5-character room code from your squad host to join an active staging lobby.',
      ),
    );

    const joinForm = el('form', 'join-form');
    this.roomCodeInput = el('input', 'tactical-input code-input');
    this.roomCodeInput.type = 'text';
    this.roomCodeInput.maxLength = ROOM_CODE_LENGTH;
    this.roomCodeInput.placeholder = 'CODE';
    this.roomCodeInput.autocomplete = 'off';
    this.roomCodeInput.spellcheck = false;
    this.roomCodeInput.setAttribute('aria-label', 'Room code');
    this.roomCodeInput.addEventListener('input', () => {
      this.roomCodeInput.value = normalizeRoomCode(this.roomCodeInput.value);
    });

    const joinBtn = el('button', 'ui-btn', 'Join');
    joinBtn.type = 'submit';
    joinForm.appendChild(this.roomCodeInput);
    joinForm.appendChild(joinBtn);
    joinForm.addEventListener('submit', (event) => {
      event.preventDefault();
      const code = normalizeRoomCode(this.roomCodeInput.value);
      this.roomCodeInput.value = code;
      if (code.length !== ROOM_CODE_LENGTH) {
        this.showError(`Enter a ${ROOM_CODE_LENGTH}-character room code.`);
        this.roomCodeInput.focus();
        return;
      }
      const nickname = this.commitNickname();
      this.callbacks.onJoinRoom({
        roomCode: code,
        nickname,
        weaponId: this.selectedWeaponId,
      });
    });

    joinCard.appendChild(joinText);
    joinCard.appendChild(joinForm);

    actions.appendChild(createCard);
    actions.appendChild(joinCard);
    shell.appendChild(actions);

    this.landingEl.appendChild(shell);
  }

  private buildLobby(): void {
    this.lobbyEl.replaceChildren();
    const shell = el('section', 'tactical-shell lobby-shell');

    // Header
    const header = el('header', 'shell-header');
    const titleBlock = el('div', 'brand-stack');
    titleBlock.appendChild(el('span', 'brand-eyebrow', 'STAGING LOBBY'));
    titleBlock.appendChild(el('h1', 'brand-title', 'OPENOUTBURST'));

    const rightCluster = el('div', 'header-right-cluster');
    const codeCluster = el('div', 'room-code-cluster');
    this.roomCodeBadge = el('span', 'room-code-badge', '-----');

    this.copyCodeBtn = el('button', 'ui-btn ui-btn-compact', 'Copy Code');
    this.copyCodeBtn.type = 'button';
    this.copyCodeBtn.addEventListener('click', () => {
      const code = this.lastRoomState?.roomCode;
      if (!code) {
        return;
      }
      this.copyTextWithFeedback(code, this.copyCodeBtn, 'Copy Code', (t) => {
        if (this.copyCodeTimer !== null) {
          window.clearTimeout(this.copyCodeTimer);
        }
        this.copyCodeTimer = t;
      });
    });

    this.copyLinkBtn = el('button', 'ui-btn ui-btn-compact ui-btn-cyan', 'Copy Invite Link');
    this.copyLinkBtn.type = 'button';
    this.copyLinkBtn.addEventListener('click', () => {
      const code = this.lastRoomState?.roomCode;
      if (!code) {
        return;
      }
      const url = `${window.location.origin}${window.location.pathname}?room=${code}`;
      this.copyTextWithFeedback(url, this.copyLinkBtn, 'Copy Invite Link', (t) => {
        if (this.copyLinkTimer !== null) {
          window.clearTimeout(this.copyLinkTimer);
        }
        this.copyLinkTimer = t;
      });
    });

    codeCluster.appendChild(this.roomCodeBadge);
    codeCluster.appendChild(this.copyCodeBtn);
    codeCluster.appendChild(this.copyLinkBtn);

    this.lobbyStatusPill = el('div', 'status-pill connecting', 'CONNECTING...');
    rightCluster.appendChild(codeCluster);
    rightCluster.appendChild(this.lobbyStatusPill);

    header.appendChild(titleBlock);
    header.appendChild(rightCluster);
    shell.appendChild(header);

    // Body grid
    const grid = el('div', 'lobby-grid');
    const leftCol = el('div', 'lobby-left-col');

    // Host Controls panel
    const controlsPanel = el('div', 'tactical-panel');
    const controlsHeader = el('div', 'panel-header-row');
    controlsHeader.appendChild(el('span', 'panel-label', 'MATCH SETTINGS'));
    this.hostControlsTag = el('span', 'host-controls-tag', 'HOST CONTROLS');
    controlsHeader.appendChild(this.hostControlsTag);
    controlsPanel.appendChild(controlsHeader);

    // Mode toggle
    const modeGroup = el('div', 'control-group');
    const modeLabelRow = el('div', 'control-label-row');
    modeLabelRow.appendChild(el('span', undefined, 'GAME MODE'));
    const modeSeg = el('div', 'segmented-group');
    this.modeCoopBtn = el('button', 'seg-btn', 'Co-op');
    this.modeCoopBtn.type = 'button';
    this.modeCoopBtn.addEventListener('click', () => {
      if (this.isLocalHost() && this.lastRoomState?.settings.mode !== 'coop') {
        this.callbacks.onLobbyUpdate({ mode: 'coop' });
      }
    });
    this.modeBrBtn = el('button', 'seg-btn', 'Battle Royale');
    this.modeBrBtn.type = 'button';
    this.modeBrBtn.addEventListener('click', () => {
      if (this.isLocalHost() && this.lastRoomState?.settings.mode !== 'br') {
        const currentBots = this.lastRoomState?.settings.botCount ?? 0;
        if (currentBots === 0) {
          this.callbacks.onLobbyUpdate({ mode: 'br', botCount: 7 });
        } else {
          this.callbacks.onLobbyUpdate({ mode: 'br' });
        }
      }
    });
    modeSeg.appendChild(this.modeCoopBtn);
    modeSeg.appendChild(this.modeBrBtn);
    modeGroup.appendChild(modeLabelRow);
    modeGroup.appendChild(modeSeg);
    controlsPanel.appendChild(modeGroup);

    // Difficulty selector
    const diffGroup = el('div', 'control-group');
    const diffLabelRow = el('div', 'control-label-row');
    diffLabelRow.appendChild(el('span', undefined, 'DIFFICULTY'));
    const diffSeg = el('div', 'segmented-group');
    for (const diff of DIFFICULTIES) {
      const btn = el('button', 'seg-btn', DIFFICULTY_PRESETS[diff].label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        if (this.isLocalHost() && this.lastRoomState?.settings.difficulty !== diff) {
          this.callbacks.onLobbyUpdate({ difficulty: diff });
        }
      });
      this.difficultyBtns.set(diff, btn);
      diffSeg.appendChild(btn);
    }
    diffGroup.appendChild(diffLabelRow);
    diffGroup.appendChild(diffSeg);
    controlsPanel.appendChild(diffGroup);

    // Bot count slider (Battle Royale only)
    this.botControlGroup = el('div', 'control-group is-hidden');
    const botLabelRow = el('div', 'control-label-row');
    const botLabel = el('label', undefined, 'BR AI BOTS');
    botLabel.setAttribute('for', 'lobby-bot-slider');
    this.botCountVal = el('span', 'control-val', '0 BOTS');
    botLabelRow.appendChild(botLabel);
    botLabelRow.appendChild(this.botCountVal);

    this.botSlider = el('input', 'bot-slider');
    this.botSlider.id = 'lobby-bot-slider';
    this.botSlider.type = 'range';
    this.botSlider.min = '0';
    this.botSlider.max = String(MAX_PLAYERS_PER_ROOM - 1);
    this.botSlider.step = '1';
    this.botSlider.value = '0';
    this.botSlider.addEventListener('input', () => {
      const count = Number.parseInt(this.botSlider.value, 10);
      this.botCountVal.textContent = `${count} ${count === 1 ? 'BOT' : 'BOTS'}`;
    });
    this.botSlider.addEventListener('change', () => {
      if (!this.isLocalHost()) {
        return;
      }
      const count = Number.parseInt(this.botSlider.value, 10);
      if (Number.isFinite(count) && count !== this.lastRoomState?.settings.botCount) {
        this.callbacks.onLobbyUpdate({ botCount: count });
      }
    });

    this.botControlGroup.appendChild(botLabelRow);
    this.botControlGroup.appendChild(this.botSlider);
    controlsPanel.appendChild(this.botControlGroup);
    leftCol.appendChild(controlsPanel);

    // Weapon Loadout panel (with Evolution preview)
    const loadoutPanel = el('div', 'tactical-panel');
    const loadoutHeader = el('div', 'panel-header-row');
    loadoutHeader.appendChild(el('span', 'panel-label', 'STARTER WEAPON & EVOLUTION'));
    loadoutPanel.appendChild(loadoutHeader);

    const lobbyWeaponGrid = el('div', 'weapon-grid');
    for (const weaponId of STARTER_WEAPON_IDS) {
      const card = this.createWeaponCard(weaponId, true);
      this.lobbyWeaponCards.set(weaponId, card);
      lobbyWeaponGrid.appendChild(card);
    }
    loadoutPanel.appendChild(lobbyWeaponGrid);
    leftCol.appendChild(loadoutPanel);

    // Roster panel
    const rosterPanel = el('div', 'tactical-panel roster-panel');
    const rosterHeader = el('div', 'panel-header-row');
    rosterHeader.appendChild(el('span', 'panel-label', 'SQUAD ROSTER'));
    this.rosterCountBadge = el('span', 'host-controls-tag', `0/${MAX_PLAYERS_PER_ROOM}`);
    rosterHeader.appendChild(this.rosterCountBadge);
    this.rosterList = el('ul', 'roster-list');

    rosterPanel.appendChild(rosterHeader);
    rosterPanel.appendChild(this.rosterList);

    grid.appendChild(leftCol);
    grid.appendChild(rosterPanel);
    shell.appendChild(grid);

    // Footer
    const footer = el('footer', 'lobby-footer');
    const leaveBtn = el('button', 'ui-btn ui-btn-leave', 'Leave');
    leaveBtn.type = 'button';
    leaveBtn.addEventListener('click', () => {
      this.callbacks.onLeaveLobby();
    });

    const footerRight = el('div', 'lobby-footer-right');
    this.waitingHostNote = el('span', 'waiting-host-note', 'Waiting for host to start...');
    this.readyBtn = el('button', 'ui-btn ui-btn-ready', 'Ready Up');
    this.readyBtn.type = 'button';
    this.readyBtn.addEventListener('click', () => {
      const localPlayer = this.lastRoomState?.players.find(
        (p) => p.id === this.lastRoomState?.localPlayerId,
      );
      const nextReady = !(localPlayer?.ready ?? false);
      this.callbacks.onLobbyUpdate({ ready: nextReady });
    });

    this.startMatchBtn = el('button', 'ui-btn ui-btn-launch', 'Start Match');
    this.startMatchBtn.type = 'button';
    this.startMatchBtn.addEventListener('click', () => {
      if (this.isLocalHost()) {
        this.callbacks.onStartMatch();
      }
    });

    footerRight.appendChild(this.waitingHostNote);
    footerRight.appendChild(this.readyBtn);
    footerRight.appendChild(this.startMatchBtn);

    footer.appendChild(leaveBtn);
    footer.appendChild(footerRight);
    shell.appendChild(footer);

    this.lobbyEl.appendChild(shell);
  }

  private createWeaponCard(weaponId: WeaponId, includeEvolution: boolean): HTMLButtonElement {
    const def = STARTER_WEAPONS[weaponId];
    const card = el('button', 'weapon-card');
    card.type = 'button';

    const topRow = el('div', 'weapon-card-top');
    const swatch = el('span', 'weapon-swatch');
    const hex = toHexColor(def.base.color);
    swatch.style.color = hex;
    swatch.style.backgroundColor = hex;
    topRow.appendChild(swatch);
    topRow.appendChild(el('span', 'weapon-title', def.name));

    const playstyle = el('div', 'weapon-playstyle', def.playstyle);
    const stats = el('div', 'weapon-stats', formatWeaponStats(weaponId));

    card.appendChild(topRow);
    card.appendChild(playstyle);
    card.appendChild(stats);

    if (includeEvolution) {
      const evoBox = el('div', 'weapon-evo-preview');
      evoBox.appendChild(el('span', 'weapon-evo-label', `EVO // ${def.evolution.name}`));
      evoBox.appendChild(el('span', 'weapon-evo-summary', def.evolution.summary));
      card.appendChild(evoBox);
    }

    card.addEventListener('click', () => {
      this.selectWeapon(weaponId, includeEvolution);
    });

    return card;
  }

  private selectWeapon(weaponId: WeaponId, notifyLobby: boolean): void {
    this.selectedWeaponId = weaponId;
    writeStorage(STORAGE_WEAPON_KEY, weaponId);
    this.syncWeaponSelectionUI();

    if (notifyLobby && this.lastRoomState !== null) {
      this.callbacks.onLobbyUpdate({ weaponId });
    }
  }

  private syncWeaponSelectionUI(): void {
    for (const weaponId of STARTER_WEAPON_IDS) {
      const selected = weaponId === this.selectedWeaponId;
      this.landingWeaponCards.get(weaponId)?.classList.toggle('is-selected', selected);
      this.lobbyWeaponCards.get(weaponId)?.classList.toggle('is-selected', selected);
    }
  }

  private commitNickname(): string {
    const clean = sanitizeNickname(this.nicknameInput.value);
    this.nicknameInput.value = clean;
    writeStorage(STORAGE_NICKNAME_KEY, clean);
    return clean;
  }

  private isLocalHost(): boolean {
    return (
      this.lastRoomState !== null &&
      this.lastRoomState.hostId === this.lastRoomState.localPlayerId
    );
  }

  private copyTextWithFeedback(
    text: string,
    button: HTMLButtonElement,
    defaultLabel: string,
    saveTimer: (timerId: number) => void,
  ): void {
    const showCopied = (): void => {
      button.textContent = 'Copied!';
      const timerId = window.setTimeout(() => {
        button.textContent = defaultLabel;
      }, 1500);
      saveTimer(timerId);
    };

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard
        .writeText(text)
        .then(showCopied)
        .catch(() => {
          this.fallbackCopy(text);
          showCopied();
        });
      return;
    }

    this.fallbackCopy(text);
    showCopied();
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
