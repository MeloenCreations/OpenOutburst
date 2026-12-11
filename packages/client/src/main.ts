import {
  WORLD_SIZE,
  generateMap,
  normalizeRoomCode,
  type ClientMessage,
  type MatchStartMessage,
  type RoomStateMessage,
} from '@openoutburst/shared';
import { AudioEngine } from './audio/AudioEngine';
import { ArenaRenderer } from './game/ArenaRenderer';
import { GameClient } from './game/GameClient';
import { NetworkClient } from './net/NetworkClient';
import { HudUI } from './ui/HudUI';
import { LeaderboardModal } from './ui/LeaderboardModal';
import { LobbyUI } from './ui/LobbyUI';
import { ScoreboardOverlay } from './ui/ScoreboardOverlay';
import { SettingsOverlay } from './ui/SettingsOverlay';

const PREVIEW_SEED = 1337;

function setRoomQueryParam(roomCode: string | null): void {
  const url = new URL(window.location.href);
  if (roomCode && roomCode.length > 0) {
    url.searchParams.set('room', roomCode);
  } else {
    url.searchParams.delete('room');
  }
  window.history.replaceState(null, '', url.toString());
}

async function bootstrap(): Promise<void> {
  const canvasHost = document.getElementById('canvas-host');
  if (!canvasHost) {
    throw new Error('Missing required DOM element #canvas-host');
  }

  const renderer = new ArenaRenderer();
  await renderer.init(canvasHost);

  const previewMap = generateMap(PREVIEW_SEED, WORLD_SIZE);
  renderer.loadMap({
    worldSize: previewMap.worldSize,
    obstacles: previewMap.obstacles,
    hazards: previewMap.hazards,
  });

  let currentRoomCode = '';
  let localPlayerId = '';
  let isHost = false;

  let network!: NetworkClient;
  let lobbyUI!: LobbyUI;
  let hudUI!: HudUI;
  let gameClient!: GameClient;
  const audio = new AudioEngine();
  audio.attachUnlockListeners();
  const leaderboardModal = new LeaderboardModal();
  const scoreboardOverlay = new ScoreboardOverlay();
  let settingsOverlay!: SettingsOverlay;

  const leaveSession = (): void => {
    settingsOverlay.close();
    scoreboardOverlay.hide();
    gameClient.stopMatch();
    currentRoomCode = '';
    localPlayerId = '';
    isHost = false;
    setRoomQueryParam(null);
    network.disconnect();
    network.connect();
    lobbyUI.showLanding();
  };

  settingsOverlay = new SettingsOverlay(audio, {
    onLeaveMatch: () => {
      leaveSession();
    },
  });

  lobbyUI = new LobbyUI({
    onCreateRoom: (payload) => {
      network.send({
        type: 'create_room',
        nickname: payload.nickname,
        mode: payload.mode,
        difficulty: payload.difficulty,
        botCount: payload.botCount,
        weaponId: payload.weaponId,
      });
    },
    onJoinRoom: (payload) => {
      network.send({
        type: 'join_room',
        roomCode: payload.roomCode,
        nickname: payload.nickname,
        weaponId: payload.weaponId,
      });
    },
    onLobbyUpdate: (payload) => {
      network.send({
        type: 'lobby_update',
        ...payload,
      });
    },
    onStartMatch: () => {
      if (import.meta.env.DEV) {
        const params = new URLSearchParams(window.location.search);
        const waveParam = params.get('wave');
        const parsedWave = waveParam ? Number.parseInt(waveParam, 10) : NaN;
        const fastDrop = params.get('fastDrop') === '1';
        if ((Number.isFinite(parsedWave) && parsedWave >= 1) || fastDrop) {
          const payload: Record<string, unknown> = { type: 'start_match' };
          if (Number.isFinite(parsedWave) && parsedWave >= 1) {
            payload.wave = parsedWave;
          }
          if (fastDrop) {
            payload.fastSupplyDrop = true;
          }
          network.send(payload as unknown as ClientMessage);
          return;
        }
      }
      network.send({ type: 'start_match' });
    },
    onLeaveLobby: () => {
      leaveSession();
    },
    onOpenLeaderboards: () => {
      leaderboardModal.open('coop');
    },
  });

  const handlePickUpgrade = (optionIndex: 0 | 1 | 2): void => {
    audio.playUpgradePick();
    hudUI.hideUpgradeOffer();
    gameClient.setUpgradeOfferActive(false);
    network.send({ type: 'pick_upgrade', optionIndex });
  };

  hudUI = new HudUI({
    onRematch: () => {
      network.send({ type: 'rematch' });
    },
    onLeaveMatch: () => {
      leaveSession();
    },
    onPickUpgrade: handlePickUpgrade,
    onOpenLeaderboards: (tab) => {
      leaderboardModal.open(tab);
    },
    onToggleMute: () => {
      audio.unlock();
      audio.toggleMuted();
    },
    onOpenSettings: () => {
      audio.unlock();
      settingsOverlay.toggle(gameClient.isInMatch());
    },
  });
  hudUI.setAudioState(audio.isMuted(), audio.getVolume());
  audio.onChange(({ muted, volume }) => {
    hudUI.setAudioState(muted, volume);
  });

  network = new NetworkClient({
    onOpen: () => {
      lobbyUI.setConnectionStatus(true);
    },
    onClose: () => {
      lobbyUI.setConnectionStatus(false);
    },
    onRoomState: (msg: RoomStateMessage) => {
      currentRoomCode = msg.roomCode;
      localPlayerId = msg.localPlayerId;
      isHost = msg.hostId === msg.localPlayerId;
      gameClient.setHost(isHost);
      setRoomQueryParam(msg.roomCode);

      if (msg.phase === 'lobby') {
        hudUI.hideUpgradeOffer();
        gameClient.setUpgradeOfferActive(false);
        gameClient.stopMatch();
        lobbyUI.showLobby(msg);
      }
    },
    onMatchStart: (msg: MatchStartMessage) => {
      localPlayerId = msg.localPlayerId;
      leaderboardModal.close();
      lobbyUI.hideAll();
      hudUI.hideMatchOver();
      hudUI.hideUpgradeOffer();
      gameClient.startMatch(msg, {
        roomCode: currentRoomCode,
        isHost,
      });
    },
    onSnapshot: (msg) => {
      gameClient.onSnapshot(msg);
    },
    onUpgradeOffer: (msg) => {
      hudUI.showUpgradeOffer(msg);
      gameClient.setUpgradeOfferActive(true);
    },
    onMatchOver: (msg) => {
      hudUI.hideUpgradeOffer();
      gameClient.setUpgradeOfferActive(false);
      gameClient.freezeForMatchOver();
      hudUI.showMatchOver(msg, isHost, localPlayerId);
    },
    onLatency: (ms) => {
      gameClient.setLatency(ms);
    },
    onError: (msg) => {
      lobbyUI.showError(msg.message);
    },
  });

  gameClient = new GameClient(renderer, network, hudUI, {
    onPickUpgrade: handlePickUpgrade,
    audio,
    scoreboard: scoreboardOverlay,
  });

  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.code !== 'Escape' || event.repeat) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT')
    ) {
      return;
    }
    if (leaderboardModal.isOpen) {
      leaderboardModal.close();
      return;
    }
    if (gameClient.isInMatch() || settingsOverlay.isOpen()) {
      event.preventDefault();
      settingsOverlay.toggle(gameClient.isInMatch());
    }
  });

  const searchParams = new URLSearchParams(window.location.search);
  const rawRoom = searchParams.get('room');
  const initialRoomCode = rawRoom ? normalizeRoomCode(rawRoom) : '';

  lobbyUI.showLanding(initialRoomCode.length > 0 ? initialRoomCode : undefined);
  lobbyUI.setConnectionStatus(network.isConnected);
  network.connect();
}

bootstrap().catch((err: unknown) => {
  console.error('Failed to bootstrap OpenOutburst client:', err);
});
