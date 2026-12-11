import type { AudioEngine, AudioState } from '../audio/AudioEngine.js';

export interface SettingsOverlayCallbacks {
  onLeaveMatch?: () => void;
}

interface ControlBindingRow {
  readonly keys: string;
  readonly action: string;
}

const CONTROL_BINDINGS: readonly ControlBindingRow[] = [
  { keys: 'WASD / ARROWS', action: 'Move' },
  { keys: 'MOUSE / LMB', action: 'Aim & Fire' },
  { keys: 'SPACE / SHIFT', action: 'Tactical Dash (i-frames)' },
  { keys: '1 / 2 / 3', action: 'Pick Level-Up Upgrade' },
  { keys: 'TAB', action: 'Live Scoreboard' },
  { keys: 'ESC', action: 'Toggle Settings' },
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

export class SettingsOverlay {
  private readonly audio: AudioEngine;
  private readonly callbacks: SettingsOverlayCallbacks;
  private readonly overlayEl: HTMLElement;
  private readonly unsubscribeAudio: () => void;

  private opened = false;
  private inMatch = false;

  private volumeSliderEl!: HTMLInputElement;
  private volumeValueEl!: HTMLElement;
  private muteBtnEl!: HTMLButtonElement;
  private leaveMatchBtnEl!: HTMLButtonElement;

  constructor(audio: AudioEngine, callbacks: SettingsOverlayCallbacks = {}) {
    this.audio = audio;
    this.callbacks = callbacks;

    this.overlayEl = this.resolveContainer(
      'settings-overlay',
      'screen-overlay settings-overlay is-hidden',
    );
    this.overlayEl.classList.add('screen-overlay', 'settings-overlay');

    this.overlayEl.addEventListener('click', (event) => {
      if (event.target === this.overlayEl) {
        this.close();
      }
    });

    this.buildDom();
    this.syncAudioUI({
      volume: this.audio.getVolume(),
      muted: this.audio.isMuted(),
    });
    this.syncMatchButtons();

    this.unsubscribeAudio = this.audio.onChange((state) => {
      this.syncAudioUI(state);
    });
  }

  open(inMatch = false): void {
    this.inMatch = inMatch;
    this.opened = true;
    this.syncMatchButtons();
    this.syncAudioUI({
      volume: this.audio.getVolume(),
      muted: this.audio.isMuted(),
    });
    this.overlayEl.classList.remove('is-hidden');
  }

  close(): void {
    this.opened = false;
    this.overlayEl.classList.add('is-hidden');
  }

  toggle(inMatch = false): boolean {
    if (this.opened) {
      this.close();
    } else {
      this.open(inMatch);
    }
    return this.opened;
  }

  isOpen(): boolean {
    return this.opened;
  }

  destroy(): void {
    this.unsubscribeAudio();
    this.close();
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
    created.setAttribute('aria-label', 'Tactical Settings');
    document.body.appendChild(created);
    return created;
  }

  private buildDom(): void {
    this.overlayEl.replaceChildren();

    const card = el('section', 'tactical-shell settings-card');

    // Header
    const header = el('header', 'shell-header settings-header');
    const titleGroup = el('div', 'brand-stack');
    const eyebrowRow = el('div', 'settings-eyebrow-row');
    eyebrowRow.appendChild(el('span', 'brand-eyebrow', 'FIELD AUDIO & KEYBINDS'));
    eyebrowRow.appendChild(el('span', 'settings-live-badge', 'MATCH CONTINUES LIVE'));

    titleGroup.appendChild(eyebrowRow);
    titleGroup.appendChild(el('h2', 'brand-title settings-title', 'TACTICAL SETTINGS'));

    const closeBtn = el('button', 'ui-btn ui-btn-compact settings-close-btn', '✕');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close settings');
    closeBtn.addEventListener('click', () => {
      this.close();
    });

    header.appendChild(titleGroup);
    header.appendChild(closeBtn);
    card.appendChild(header);

    // Audio Panel
    const audioPanel = el('div', 'tactical-panel settings-section');
    const audioHeader = el('div', 'panel-header-row');
    audioHeader.appendChild(el('span', 'panel-label', 'SYNTHESIZED AUDIO'));
    audioHeader.appendChild(el('span', 'host-controls-tag', 'WEB AUDIO'));
    audioPanel.appendChild(audioHeader);

    const volumeRow = el('div', 'settings-audio-row');
    const sliderWrap = el('div', 'settings-slider-wrap');
    const sliderLabelRow = el('div', 'control-label-row');
    sliderLabelRow.appendChild(el('span', undefined, 'Master Volume'));
    this.volumeValueEl = el('span', 'control-val', '55%');
    sliderLabelRow.appendChild(this.volumeValueEl);

    this.volumeSliderEl = el('input', 'settings-slider');
    this.volumeSliderEl.type = 'range';
    this.volumeSliderEl.min = '0';
    this.volumeSliderEl.max = '100';
    this.volumeSliderEl.step = '1';
    this.volumeSliderEl.setAttribute('aria-label', 'Master Volume');
    this.volumeSliderEl.addEventListener('input', () => {
      const pct = Number(this.volumeSliderEl.value);
      if (Number.isFinite(pct)) {
        this.audio.unlock();
        this.audio.setVolume(pct / 100);
      }
    });

    sliderWrap.appendChild(sliderLabelRow);
    sliderWrap.appendChild(this.volumeSliderEl);
    volumeRow.appendChild(sliderWrap);

    const audioActions = el('div', 'settings-audio-actions');

    this.muteBtnEl = el('button', 'ui-btn ui-btn-compact settings-mute-btn', 'AUDIO: ON');
    this.muteBtnEl.type = 'button';
    this.muteBtnEl.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.toggleMuted();
    });

    const testSfxBtn = el('button', 'ui-btn ui-btn-compact ui-btn-cyan', 'TEST SFX');
    testSfxBtn.type = 'button';
    testSfxBtn.addEventListener('click', () => {
      this.audio.unlock();
      this.audio.playTestTone();
    });

    audioActions.appendChild(this.muteBtnEl);
    audioActions.appendChild(testSfxBtn);
    volumeRow.appendChild(audioActions);
    audioPanel.appendChild(volumeRow);
    card.appendChild(audioPanel);

    // Controls Panel
    const controlsPanel = el('div', 'tactical-panel settings-section');
    const controlsHeader = el('div', 'panel-header-row');
    controlsHeader.appendChild(el('span', 'panel-label', 'COMBAT CONTROLS'));
    controlsHeader.appendChild(el('span', 'host-controls-tag', 'KEYBOARD + MOUSE'));
    controlsPanel.appendChild(controlsHeader);

    const grid = el('div', 'settings-controls-grid');
    for (const binding of CONTROL_BINDINGS) {
      const item = el('div', 'settings-control-item');
      item.appendChild(el('kbd', 'settings-keycap', binding.keys));
      item.appendChild(el('span', 'settings-control-action', binding.action));
      grid.appendChild(item);
    }
    controlsPanel.appendChild(grid);
    card.appendChild(controlsPanel);

    // Footer
    const footer = el('footer', 'settings-footer');

    this.leaveMatchBtnEl = el('button', 'ui-btn ui-btn-leave', 'LEAVE MATCH');
    this.leaveMatchBtnEl.type = 'button';
    this.leaveMatchBtnEl.addEventListener('click', () => {
      this.close();
      this.callbacks.onLeaveMatch?.();
    });

    const resumeBtn = el('button', 'ui-btn ui-btn-cyan', 'RESUME');
    resumeBtn.type = 'button';
    resumeBtn.addEventListener('click', () => {
      this.close();
    });

    footer.appendChild(this.leaveMatchBtnEl);
    footer.appendChild(resumeBtn);
    card.appendChild(footer);

    this.overlayEl.appendChild(card);
  }

  private syncAudioUI(state: AudioState): void {
    const pct = Math.round(Math.min(1, Math.max(0, state.volume)) * 100);
    this.volumeSliderEl.value = String(pct);
    this.volumeValueEl.textContent = state.muted ? `${pct}% (MUTED)` : `${pct}%`;

    this.muteBtnEl.textContent = state.muted ? 'AUDIO: MUTED' : 'AUDIO: ON';
    this.muteBtnEl.classList.toggle('is-muted', state.muted);
    this.muteBtnEl.setAttribute('aria-pressed', String(state.muted));
  }

  private syncMatchButtons(): void {
    this.leaveMatchBtnEl.classList.toggle('is-hidden', !this.inMatch);
  }
}
