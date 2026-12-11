import { expect, test, type Page } from '@playwright/test';

interface ErrorTracker {
  consoleErrors: string[];
  pageErrors: string[];
  externalRequests: string[];
}

function isLocalUrl(rawUrl: string): boolean {
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:') || rawUrl.startsWith('about:')) {
    return true;
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost';
  } catch {
    return false;
  }
}

async function attachOfflineAndErrorGuards(page: Page): Promise<ErrorTracker> {
  const tracker: ErrorTracker = {
    consoleErrors: [],
    pageErrors: [],
    externalRequests: [],
  };

  await page.route('**/*', async (route) => {
    const url = route.request().url();
    if (!isLocalUrl(url)) {
      tracker.externalRequests.push(url);
      await route.abort('internetdisconnected');
      return;
    }
    await route.continue();
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      tracker.consoleErrors.push(msg.text());
    }
  });

  page.on('pageerror', (err) => {
    tracker.pageErrors.push(err.message || String(err));
  });

  return tracker;
}

function assertZeroErrors(tracker: ErrorTracker, label: string): void {
  expect(tracker.externalRequests, `${label} external network requests (must run 100% offline)`).toEqual([]);
  expect(tracker.consoleErrors, `${label} console errors`).toEqual([]);
  expect(tracker.pageErrors, `${label} page errors`).toEqual([]);
}

async function waitForOnline(page: Page): Promise<void> {
  await expect(page.locator('#landing-overlay .status-pill')).toHaveText('ONLINE');
}

test.describe('OpenOutburst E2E Smoke & Multiplayer Verification', () => {
  test('Co-op flow: Landing -> Create Room -> Start -> Move/Shoot/Controls with zero console errors', async ({
    page,
  }) => {
    const errors = await attachOfflineAndErrorGuards(page);

    await page.goto('/');
    await expect(page.locator('#landing-overlay')).toBeVisible();
    await waitForOnline(page);

    // Fill nickname & create a Co-op room
    await page.locator('#landing-nickname').fill('E2ECoop');
    await page.getByRole('button', { name: 'Create Room' }).click();

    await expect(page.locator('#lobby-overlay')).toBeVisible();
    const roomCode = (await page.locator('.room-code-badge').textContent())?.trim() ?? '';
    expect(roomCode).toMatch(/^[A-Z0-9]{5}$/);

    // Start match
    await page.getByRole('button', { name: 'Start Match' }).click();
    await expect(page.locator('#hud-overlay')).toBeVisible();
    await expect(page.locator('.hud-coop-pill')).toBeVisible();
    await expect(page.locator('.hud-coop-wave')).toContainText('WAVE 1');

    // Verify PixiJS WebGL canvas mounted cleanly
    const canvas = page.locator('#canvas-host canvas');
    await expect(canvas).toBeVisible();
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    expect((box?.width ?? 0) > 600).toBeTruthy();
    expect((box?.height ?? 0) > 400).toBeTruthy();

    // Active gameplay: move, dash, aim & shoot in a sweep to engage initial zombies
    const cx = (box?.x ?? 0) + (box?.width ?? 1280) * 0.5;
    const cy = (box?.y ?? 0) + (box?.height ?? 800) * 0.5;
    await page.mouse.move(cx + 180, cy);
    await page.mouse.down();
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(350);
    await page.keyboard.press('Space');
    await page.mouse.move(cx, cy - 180);
    await page.waitForTimeout(450);
    await page.keyboard.up('KeyD');
    await page.keyboard.down('KeyW');
    await page.mouse.move(cx - 180, cy + 40);
    await page.waitForTimeout(450);
    await page.keyboard.up('KeyW');
    await page.mouse.up();

    // If an upgrade offer popped up during combat, pick option 1 to verify non-blocking draft
    const upgradeDock = page.locator('#hud-upgrade-dock');
    if (await upgradeDock.isVisible()) {
      await page.keyboard.press('Digit1');
      await expect(upgradeDock).toBeHidden();
    }

    // Verify non-pausing Esc Settings / Audio overlay
    await page.keyboard.press('Escape');
    await expect(page.locator('#settings-overlay')).toBeVisible();
    await expect(page.locator('#settings-overlay')).toContainText('MATCH CONTINUES LIVE');
    await page.keyboard.press('Escape');
    await expect(page.locator('#settings-overlay')).toBeHidden();

    // Verify Tab Live Scoreboard overlay
    await page.keyboard.down('Tab');
    await expect(page.locator('#scoreboard-overlay')).toBeVisible();
    await expect(page.locator('#scoreboard-overlay')).toContainText('E2ECoop');
    await page.keyboard.up('Tab');
    await expect(page.locator('#scoreboard-overlay')).toBeHidden();

    assertZeroErrors(errors, 'Co-op flow');
  });

  test('Two concurrent browser contexts join via ?room=CODE and synchronize movement', async ({
    browser,
  }) => {
    const contextA = await browser.newContext();
    const contextB = await browser.newContext();
    const pageA = await contextA.newPage();
    const pageB = await contextB.newPage();

    const errorsA = await attachOfflineAndErrorGuards(pageA);
    const errorsB = await attachOfflineAndErrorGuards(pageB);

    try {
      // Host creates room
      await pageA.goto('/');
      await waitForOnline(pageA);
      await pageA.locator('#landing-nickname').fill('AlphaHost');
      await pageA.getByRole('button', { name: 'Create Room' }).click();
      await expect(pageA.locator('#lobby-overlay')).toBeVisible();

      const roomCode = (await pageA.locator('.room-code-badge').textContent())?.trim() ?? '';
      expect(roomCode).toMatch(/^[A-Z0-9]{5}$/);

      // Second player opens direct ?room=CODE invite URL
      await pageB.goto(`/?room=${roomCode}`);
      await waitForOnline(pageB);
      await expect(pageB.locator('input[aria-label="Room code"]')).toHaveValue(roomCode);
      await pageB.locator('#landing-nickname').fill('BravoJoin');
      await pageB.getByRole('button', { name: 'Join', exact: true }).click();

      // Both players see each other in the staging lobby roster
      await expect(pageB.locator('#lobby-overlay')).toBeVisible();
      await expect(pageA.locator('#lobby-overlay')).toContainText('BravoJoin');
      await expect(pageB.locator('#lobby-overlay')).toContainText('AlphaHost');

      // Host starts match; both transition to live HUD with 2/12 players
      await pageA.getByRole('button', { name: 'Start Match' }).click();
      await expect(pageA.locator('#hud-overlay')).toBeVisible();
      await expect(pageB.locator('#hud-overlay')).toBeVisible();
      await expect(pageA.locator('#hud-overlay')).toContainText('2/12');
      await expect(pageB.locator('#hud-overlay')).toContainText('2/12');

      // Simultaneous movement & dashing on both clients
      await Promise.all([
        (async () => {
          await pageA.keyboard.down('KeyD');
          await pageA.waitForTimeout(450);
          await pageA.keyboard.press('Space');
          await pageA.waitForTimeout(250);
          await pageA.keyboard.up('KeyD');
        })(),
        (async () => {
          await pageB.keyboard.down('KeyA');
          await pageB.waitForTimeout(450);
          await pageB.keyboard.press('Space');
          await pageB.waitForTimeout(250);
          await pageB.keyboard.up('KeyA');
        })(),
      ]);

      // Verify both players appear live in each other's Tab scoreboard
      await pageB.keyboard.down('Tab');
      await expect(pageB.locator('#scoreboard-overlay')).toBeVisible();
      await expect(pageB.locator('#scoreboard-overlay')).toContainText('AlphaHost');
      await expect(pageB.locator('#scoreboard-overlay')).toContainText('BravoJoin');
      await pageB.keyboard.up('Tab');

      assertZeroErrors(errorsA, 'Multi-client Host (A)');
      assertZeroErrors(errorsB, 'Multi-client Joiner (B)');
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });

  test('Battle Royale with AI Bots starts, ticks grace countdown, and leaderboard API responds', async ({
    page,
    request,
  }) => {
    const errors = await attachOfflineAndErrorGuards(page);

    // Verify REST health & leaderboard endpoints
    const healthRes = await request.get('/health');
    expect(healthRes.status()).toBe(200);
    const healthJson = (await healthRes.json()) as { ok: boolean; tickRate: number };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.tickRate).toBe(30);

    const coopLbRes = await request.get('/api/leaderboard/coop?difficulty=all&limit=10');
    expect(coopLbRes.status()).toBe(200);
    const coopLbJson = (await coopLbRes.json()) as { entries: unknown[] };
    expect(Array.isArray(coopLbJson.entries)).toBe(true);

    const brLbRes = await request.get('/api/leaderboard/br?limit=10');
    expect(brLbRes.status()).toBe(200);
    const brLbJson = (await brLbRes.json()) as { entries: unknown[] };
    expect(Array.isArray(brLbJson.entries)).toBe(true);

    // Open app, check Leaderboards modal on Landing
    await page.goto('/');
    await waitForOnline(page);
    await page.getByRole('button', { name: 'Leaderboards' }).click();
    await expect(page.locator('#leaderboard-overlay')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#leaderboard-overlay')).toBeHidden();

    // Create room -> switch to Battle Royale -> verify AI Bots default -> start match
    await page.locator('#landing-nickname').fill('E2ERoyale');
    await page.getByRole('button', { name: 'Create Room' }).click();
    await expect(page.locator('#lobby-overlay')).toBeVisible();

    await page.getByRole('button', { name: 'Battle Royale' }).click();
    await expect(page.locator('#lobby-overlay')).toContainText('7 BOTS');

    await page.getByRole('button', { name: 'Start Match' }).click();
    await expect(page.locator('#hud-overlay')).toBeVisible();
    await expect(page.locator('.hud-br-pill')).toBeVisible();
    await expect(page.locator('.hud-br-alive')).toContainText('ALIVE:');
    await expect(page.locator('.hud-br-alive')).toContainText('/ 8');

    // Verify 20s PvP Grace Period banner is active and counting down
    const graceBanner = page.locator('.hud-grace-banner');
    await expect(graceBanner).toBeVisible();
    const initialGraceText = (await graceBanner.textContent()) ?? '';
    expect(initialGraceText).toMatch(/PVP GRACE PERIOD:\s*\d+s/i);
    const initialMatch = initialGraceText.match(/(\d+)s/);
    const initialSec = initialMatch ? Number.parseInt(initialMatch[1], 10) : 20;

    // Move briefly while grace ticks down
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(1500);
    await page.keyboard.up('KeyW');

    const laterGraceText = (await graceBanner.textContent()) ?? '';
    const laterMatch = laterGraceText.match(/(\d+)s/);
    const laterSec = laterMatch ? Number.parseInt(laterMatch[1], 10) : initialSec;
    expect(laterSec).toBeLessThan(initialSec);

    assertZeroErrors(errors, 'Battle Royale + Bots + Leaderboards');
  });
});
