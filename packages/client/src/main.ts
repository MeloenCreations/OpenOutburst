import { Application, Container, Graphics } from 'pixi.js';
import {
  COLORS,
  MIN_SPAWN_CLEARANCE,
  SPATIAL_CELL_SIZE,
  STARTER_WEAPON_IDS,
  STARTER_WEAPONS,
  WORLD_EDGE_PADDING,
  WORLD_SIZE,
  generateMap,
  type GeneratedMap,
  type MapHazard,
  type MapObstacle,
  type RectObstacle,
} from '@openoutburst/shared';

const DEFAULT_SEED = 1337;
const MIN_ZOOM = 0.16;
const MAX_ZOOM = 2.4;
const PAN_SPEED_PX_PER_SEC = 950;

function toCssHex(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

function getElement<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`Missing required DOM element #${id}`);
  }
  return el as T;
}

function renderWeaponPills(container: HTMLElement): void {
  container.replaceChildren();
  for (const weaponId of STARTER_WEAPON_IDS) {
    const weapon = STARTER_WEAPONS[weaponId];
    const pill = document.createElement('div');
    pill.className = 'weapon-pill';
    pill.title = `${weapon.name} — ${weapon.description}`;

    const swatch = document.createElement('span');
    swatch.className = 'weapon-swatch';
    const cssColor = toCssHex(weapon.base.color);
    swatch.style.backgroundColor = cssColor;
    swatch.style.boxShadow = `0 0 8px ${cssColor}`;

    const meta = document.createElement('div');
    meta.className = 'weapon-meta';

    const nameEl = document.createElement('span');
    nameEl.className = 'weapon-name';
    nameEl.textContent = weapon.name;

    const roleEl = document.createElement('span');
    roleEl.className = 'weapon-role';
    roleEl.textContent = `${weapon.base.damage} DMG · ${weapon.base.fireRate}/s`;

    meta.append(nameEl, roleEl);
    pill.append(swatch, meta);
    container.append(pill);
  }
}

function drawArenaGrid(layer: Container, worldSize: number): void {
  const floor = new Graphics();
  floor.rect(0, 0, worldSize, worldSize).fill({ color: COLORS.arenaFloor });
  layer.addChild(floor);

  const minorGrid = new Graphics();
  for (let pos = SPATIAL_CELL_SIZE; pos < worldSize; pos += SPATIAL_CELL_SIZE) {
    minorGrid.moveTo(pos, 0).lineTo(pos, worldSize);
    minorGrid.moveTo(0, pos).lineTo(worldSize, pos);
  }
  minorGrid.stroke({ color: COLORS.arenaGrid, width: 1, alpha: 0.75 });
  layer.addChild(minorGrid);

  const majorStep = SPATIAL_CELL_SIZE * 4;
  const majorGrid = new Graphics();
  for (let pos = majorStep; pos < worldSize; pos += majorStep) {
    majorGrid.moveTo(pos, 0).lineTo(pos, worldSize);
    majorGrid.moveTo(0, pos).lineTo(worldSize, pos);
  }
  majorGrid.stroke({ color: COLORS.arenaGrid, width: 2, alpha: 1 });
  layer.addChild(majorGrid);

  const edgeGuide = new Graphics();
  edgeGuide
    .rect(
      WORLD_EDGE_PADDING,
      WORLD_EDGE_PADDING,
      worldSize - WORLD_EDGE_PADDING * 2,
      worldSize - WORLD_EDGE_PADDING * 2,
    )
    .stroke({ color: COLORS.obstacleEdge, width: 1, alpha: 0.3 });
  layer.addChild(edgeGuide);

  const outerGlow = new Graphics();
  outerGlow
    .rect(-14, -14, worldSize + 28, worldSize + 28)
    .stroke({ color: COLORS.telegraphRed, width: 20, alpha: 0.14 });
  layer.addChild(outerGlow);

  const perimeter = new Graphics();
  perimeter
    .rect(0, 0, worldSize, worldSize)
    .stroke({ color: COLORS.telegraphRed, width: 5, alpha: 0.88 });
  layer.addChild(perimeter);
}

function drawHazards(layer: Container, hazards: readonly MapHazard[]): void {
  const toxicPuddles = hazards.filter((h) => h.kind === 'toxic_puddle');
  const bioSludges = hazards.filter((h) => h.kind === 'bio_sludge');

  if (bioSludges.length > 0) {
    const sludgeGlow = new Graphics();
    const sludgeCore = new Graphics();
    const sludgeDetails = new Graphics();

    for (const h of bioSludges) {
      sludgeGlow.circle(h.x, h.y, h.r * 1.09);
      sludgeCore.circle(h.x, h.y, h.r);
      sludgeDetails.circle(h.x - h.r * 0.24, h.y - h.r * 0.18, h.r * 0.34);
      sludgeDetails.circle(h.x + h.r * 0.28, h.y + h.r * 0.2, h.r * 0.24);
    }

    sludgeGlow.fill({ color: COLORS.hazardSludge, alpha: 0.22 });
    sludgeCore
      .fill({ color: COLORS.hazardSludge, alpha: 0.45 })
      .stroke({ color: 0xa1743a, width: 2, alpha: 0.72 });
    sludgeDetails.fill({ color: 0x4a3316, alpha: 0.5 });
    layer.addChild(sludgeGlow, sludgeCore, sludgeDetails);
  }

  if (toxicPuddles.length > 0) {
    const toxicGlow = new Graphics();
    const toxicCore = new Graphics();
    const toxicBubbles = new Graphics();

    for (const h of toxicPuddles) {
      toxicGlow.circle(h.x, h.y, h.r * 1.15);
      toxicCore.circle(h.x, h.y, h.r);
      toxicBubbles.circle(h.x - h.r * 0.3, h.y - h.r * 0.22, Math.max(4, h.r * 0.14));
      toxicBubbles.circle(h.x + h.r * 0.26, h.y + h.r * 0.16, Math.max(3, h.r * 0.1));
      toxicBubbles.circle(h.x + h.r * 0.08, h.y - h.r * 0.36, Math.max(2.5, h.r * 0.08));
    }

    toxicGlow.fill({ color: COLORS.hazardToxic, alpha: 0.14 });
    toxicCore
      .fill({ color: COLORS.hazardToxic, alpha: 0.26 })
      .stroke({ color: COLORS.hazardToxic, width: 2, alpha: 0.8 });
    toxicBubbles.fill({ color: 0x86efac, alpha: 0.48 });
    layer.addChild(toxicGlow, toxicCore, toxicBubbles);
  }
}

function drawObstacles(layer: Container, obstacles: readonly MapObstacle[]): void {
  const shadows = new Graphics();
  const bodies = new Graphics();
  const bevels = new Graphics();
  const carCabins = new Graphics();

  let hasCars = false;
  for (const obs of obstacles) {
    if (obs.shape === 'circle') {
      shadows.circle(obs.x + 6, obs.y + 8, obs.r);
      bodies.circle(obs.x, obs.y, obs.r);
      bevels.circle(obs.x, obs.y, Math.max(4, obs.r * 0.62));
      continue;
    }

    const rectObs: RectObstacle = obs;
    const cornerRadius = rectObs.kind === 'car' ? 8 : 3;
    shadows.roundRect(rectObs.x + 6, rectObs.y + 8, rectObs.w, rectObs.h, cornerRadius);
    bodies.roundRect(rectObs.x, rectObs.y, rectObs.w, rectObs.h, cornerRadius);

    const inset = rectObs.kind === 'car' ? 7 : 5;
    if (rectObs.w > inset * 2 && rectObs.h > inset * 2) {
      bevels.roundRect(
        rectObs.x + inset,
        rectObs.y + inset,
        rectObs.w - inset * 2,
        rectObs.h - inset * 2,
        Math.max(2, cornerRadius - 2),
      );
    }

    if (rectObs.kind === 'car') {
      hasCars = true;
      const horizontal = rectObs.w >= rectObs.h;
      const cabinX = horizontal ? rectObs.x + rectObs.w * 0.24 : rectObs.x + rectObs.w * 0.16;
      const cabinY = horizontal ? rectObs.y + rectObs.h * 0.16 : rectObs.y + rectObs.h * 0.24;
      const cabinW = horizontal ? rectObs.w * 0.5 : rectObs.w * 0.68;
      const cabinH = horizontal ? rectObs.h * 0.68 : rectObs.h * 0.5;
      carCabins.roundRect(cabinX, cabinY, cabinW, cabinH, 4);
    }
  }

  if (obstacles.length > 0) {
    shadows.fill({ color: 0x04060a, alpha: 0.58 });
    bodies
      .fill({ color: COLORS.obstacleFill })
      .stroke({ color: COLORS.obstacleEdge, width: 2.5 });
    bevels.stroke({ color: 0x4d5e78, width: 1, alpha: 0.55 });
    layer.addChild(shadows, bodies, bevels);
  } else {
    shadows.destroy();
    bodies.destroy();
    bevels.destroy();
  }

  if (hasCars) {
    carCabins
      .fill({ color: 0x151c28, alpha: 0.85 })
      .stroke({ color: 0x4b5d78, width: 1.5, alpha: 0.8 });
    layer.addChild(carCabins);
  } else {
    carCabins.destroy();
  }
}

function drawSpawns(layer: Container, map: GeneratedMap): void {
  const clearanceRings = new Graphics();
  clearanceRings.circle(map.coopSpawnCenter.x, map.coopSpawnCenter.y, MIN_SPAWN_CLEARANCE);
  clearanceRings
    .fill({ color: COLORS.playerCyan, alpha: 0.06 })
    .stroke({ color: COLORS.playerCyan, width: 1.5, alpha: 0.5 });

  const brClearance = new Graphics();
  const brMarkers = new Graphics();
  for (const spawn of map.brSpawns) {
    brClearance.circle(spawn.x, spawn.y, MIN_SPAWN_CLEARANCE);
    brMarkers.circle(spawn.x, spawn.y, 9);
  }
  brClearance
    .fill({ color: COLORS.playerAmber, alpha: 0.05 })
    .stroke({ color: COLORS.playerAmber, width: 1.5, alpha: 0.42 });
  brMarkers
    .fill({ color: COLORS.playerAmber, alpha: 0.92 })
    .stroke({ color: COLORS.arenaFloor, width: 2.5 });

  const coopMarker = new Graphics();
  const cx = map.coopSpawnCenter.x;
  const cy = map.coopSpawnCenter.y;
  coopMarker
    .circle(cx, cy, 12)
    .fill({ color: COLORS.playerCyan, alpha: 0.9 })
    .stroke({ color: COLORS.arenaFloor, width: 2.5 });

  const coopCrosshair = new Graphics();
  coopCrosshair
    .moveTo(cx - 24, cy)
    .lineTo(cx + 24, cy)
    .moveTo(cx, cy - 24)
    .lineTo(cx, cy + 24)
    .stroke({ color: COLORS.playerCyan, width: 2, alpha: 0.85 });

  layer.addChild(clearanceRings, brClearance, brMarkers, coopCrosshair, coopMarker);
}

async function bootstrap(): Promise<void> {
  const canvasHost = getElement<HTMLDivElement>('canvas-host');
  const seedForm = getElement<HTMLFormElement>('seed-form');
  const seedInput = getElement<HTMLInputElement>('seed-input');
  const newSeedBtn = getElement<HTMLButtonElement>('new-seed-btn');
  const toggleSpawnsBtn = getElement<HTMLButtonElement>('toggle-spawns-btn');
  const resetViewBtn = getElement<HTMLButtonElement>('reset-view-btn');
  const zoomReadout = getElement<HTMLSpanElement>('zoom-readout');
  const statArena = getElement<HTMLSpanElement>('stat-arena');
  const statObstacles = getElement<HTMLSpanElement>('stat-obstacles');
  const statHazards = getElement<HTMLSpanElement>('stat-hazards');
  const statSpawns = getElement<HTMLSpanElement>('stat-spawns');
  const weaponPills = getElement<HTMLDivElement>('weapon-pills');

  renderWeaponPills(weaponPills);

  const app = new Application();
  await app.init({
    resizeTo: window,
    background: COLORS.arenaFloor,
    antialias: true,
    resolution: window.devicePixelRatio || 1,
    autoDensity: true,
  });

  canvasHost.appendChild(app.canvas);

  const worldContainer = new Container();
  const arenaLayer = new Container();
  const hazardLayer = new Container();
  const obstacleLayer = new Container();
  const spawnLayer = new Container();

  worldContainer.addChild(arenaLayer, hazardLayer, obstacleLayer, spawnLayer);
  app.stage.addChild(worldContainer);

  let currentSeed = DEFAULT_SEED;
  let currentWorldSize = WORLD_SIZE;
  let showSpawns = true;
  let zoom = 1;

  const updateZoomReadout = (): void => {
    zoomReadout.textContent = `${Math.round(zoom * 100)}%`;
  };

  const fitArenaToViewport = (): void => {
    const viewW = app.screen.width;
    const viewH = app.screen.height;
    const pad = 48;
    const fitScale = Math.min(
      (viewW - pad * 2) / currentWorldSize,
      (viewH - pad * 2) / currentWorldSize,
    );
    zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, fitScale));
    worldContainer.scale.set(zoom);
    worldContainer.position.set(
      (viewW - currentWorldSize * zoom) * 0.5,
      (viewH - currentWorldSize * zoom) * 0.5,
    );
    updateZoomReadout();
  };

  const renderMap = (seed: number): void => {
    currentSeed = seed;
    seedInput.value = String(seed);

    const map = generateMap(seed, WORLD_SIZE);
    currentWorldSize = map.worldSize;

    for (const layer of [arenaLayer, hazardLayer, obstacleLayer, spawnLayer]) {
      const removed = layer.removeChildren();
      for (const child of removed) {
        child.destroy();
      }
    }

    drawArenaGrid(arenaLayer, map.worldSize);
    drawHazards(hazardLayer, map.hazards);
    drawObstacles(obstacleLayer, map.obstacles);
    drawSpawns(spawnLayer, map);
    spawnLayer.visible = showSpawns;

    statArena.textContent = `${map.worldSize}×${map.worldSize}`;
    statObstacles.textContent = String(map.obstacles.length);
    statHazards.textContent = String(map.hazards.length);
    statSpawns.textContent = String(map.brSpawns.length);
  };

  renderMap(currentSeed);
  fitArenaToViewport();

  seedForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const parsed = Number(seedInput.value);
    const nextSeed = Number.isFinite(parsed) ? Math.trunc(parsed) : DEFAULT_SEED;
    renderMap(nextSeed);
  });

  newSeedBtn.addEventListener('click', () => {
    const nextSeed = Math.floor(Math.random() * 900_000) + 100_000;
    renderMap(nextSeed);
  });

  toggleSpawnsBtn.addEventListener('click', () => {
    showSpawns = !showSpawns;
    spawnLayer.visible = showSpawns;
    toggleSpawnsBtn.classList.toggle('active', showSpawns);
    toggleSpawnsBtn.textContent = showSpawns ? 'Spawns: ON' : 'Spawns: OFF';
  });

  resetViewBtn.addEventListener('click', () => {
    fitArenaToViewport();
  });

  // Pointer drag panning
  let dragging = false;
  let lastPointerX = 0;
  let lastPointerY = 0;

  app.canvas.addEventListener('pointerdown', (event: PointerEvent) => {
    if (event.button !== 0 && event.button !== 1) {
      return;
    }
    dragging = true;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    canvasHost.classList.add('dragging');
    app.canvas.setPointerCapture(event.pointerId);
  });

  app.canvas.addEventListener('pointermove', (event: PointerEvent) => {
    if (!dragging) {
      return;
    }
    const dx = event.clientX - lastPointerX;
    const dy = event.clientY - lastPointerY;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    worldContainer.x += dx;
    worldContainer.y += dy;
  });

  const endDrag = (event: PointerEvent): void => {
    if (!dragging) {
      return;
    }
    dragging = false;
    canvasHost.classList.remove('dragging');
    if (app.canvas.hasPointerCapture(event.pointerId)) {
      app.canvas.releasePointerCapture(event.pointerId);
    }
  };

  app.canvas.addEventListener('pointerup', endDrag);
  app.canvas.addEventListener('pointercancel', endDrag);

  // Cursor-centered mouse wheel zoom
  app.canvas.addEventListener(
    'wheel',
    (event: WheelEvent) => {
      event.preventDefault();
      const rect = app.canvas.getBoundingClientRect();
      const cursorX = event.clientX - rect.left;
      const cursorY = event.clientY - rect.top;

      const worldX = (cursorX - worldContainer.x) / zoom;
      const worldY = (cursorY - worldContainer.y) / zoom;

      const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
      const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom * factor));
      if (nextZoom === zoom) {
        return;
      }

      zoom = nextZoom;
      worldContainer.scale.set(zoom);
      worldContainer.position.set(cursorX - worldX * zoom, cursorY - worldY * zoom);
      updateZoomReadout();
    },
    { passive: false },
  );

  // Keyboard WASD / Arrow panning + R fit arena
  const pressedKeys = new Set<string>();

  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (document.activeElement === seedInput) {
      return;
    }
    const key = event.key.toLowerCase();
    if (key === 'r') {
      fitArenaToViewport();
      return;
    }
    pressedKeys.add(key);
  });

  window.addEventListener('keyup', (event: KeyboardEvent) => {
    pressedKeys.delete(event.key.toLowerCase());
  });

  window.addEventListener('blur', () => {
    pressedKeys.clear();
  });

  app.ticker.add((ticker) => {
    let moveX = 0;
    let moveY = 0;
    if (pressedKeys.has('w') || pressedKeys.has('arrowup')) moveY += 1;
    if (pressedKeys.has('s') || pressedKeys.has('arrowdown')) moveY -= 1;
    if (pressedKeys.has('a') || pressedKeys.has('arrowleft')) moveX += 1;
    if (pressedKeys.has('d') || pressedKeys.has('arrowright')) moveX -= 1;

    if (moveX !== 0 || moveY !== 0) {
      const len = Math.hypot(moveX, moveY);
      const dtSec = ticker.deltaMS / 1000;
      worldContainer.x += (moveX / len) * PAN_SPEED_PX_PER_SEC * dtSec;
      worldContainer.y += (moveY / len) * PAN_SPEED_PX_PER_SEC * dtSec;
    }
  });
}

void bootstrap();
