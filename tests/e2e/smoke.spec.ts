import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { ZbDebug } from '../../src/debug';

const SHOTS_DIR = path.resolve('test-results', 'screenshots');
const SAVE_KEY = 'zombie-blaster.save';
/** The full level takes ~100 s of game time; run the clock 4× so a SwiftShader CI box finishes in time. */
const FAST = './?speed=4';
const TIERS: Record<string, number> = { pistol: 1, rifle: 2, shotgun: 3, gatling: 4, rocket: 5 };

/** Console output that means something broke, including WebGL errors Chrome reports as warnings. */
const WEBGL_WARNING = /webgl|GL_INVALID|GL ERROR|THREE\./i;

type Debug = { -readonly [K in keyof ZbDebug]: ZbDebug[K] };

function debug(page: Page): Promise<Debug> {
  return page.evaluate(() => {
    const d = window.__ZB_DEBUG__;
    if (!d) {
      throw new Error('window.__ZB_DEBUG__ missing');
    }
    return JSON.parse(JSON.stringify(d)) as Debug;
  });
}

/** Collects every console error, page error, WebGL warning and failed request for the whole test. */
function watchProblems(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' || (msg.type() === 'warning' && WEBGL_WARNING.test(msg.text()))) {
      problems.push(`console.${msg.type()}: ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('requestfailed', (req) => problems.push(`requestfailed: ${req.url()} ${req.failure()?.errorText ?? ''}`));
  page.on('response', (res) => {
    if (res.status() >= 400) {
      problems.push(`HTTP ${res.status()}: ${res.url()}`);
    }
  });
  return problems;
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS_DIR, name) });
}

/**
 * Screenshots the WebGL canvas and measures it in the page with a 2D canvas: how many distinct
 * colours it has and how many pixels differ from the first one. A blank or cleared-only canvas fails both.
 */
async function expectCanvasRendered(page: Page): Promise<void> {
  const png = await page.getByTestId('game-canvas').screenshot();
  const stats = await page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const bitmap = await createImageBitmap(blob);
    const c = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = c.getContext('2d');
    if (!ctx) {
      throw new Error('no 2d context');
    }
    ctx.drawImage(bitmap, 0, 0);
    const { data } = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const colours = new Set<number>();
    const [r0 = 0, g0 = 0, b0 = 0] = data;
    let varied = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      colours.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
      if (Math.abs(r - r0) + Math.abs(g - g0) + Math.abs(b - b0) > 24) {
        varied++;
      }
    }
    return { distinct: colours.size, variedRatio: varied / (data.length / 4), width: bitmap.width, height: bitmap.height };
  }, png.toString('base64'));
  expect(stats.width).toBeGreaterThan(300);
  expect(stats.height).toBeGreaterThan(600);
  expect(stats.distinct, `distinct colours ${JSON.stringify(stats)}`).toBeGreaterThan(60);
  expect(stats.variedRatio, `pixels differing from the corner ${JSON.stringify(stats)}`).toBeGreaterThan(0.2);
}

/** Raw multi-touch through CDP, so the Pointer Events path sees real touch pointers. */
class Touch {
  private constructor(
    private readonly cdp: CDPSession,
    private readonly page: Page,
  ) {}

  static async open(page: Page): Promise<Touch> {
    return new Touch(await page.context().newCDPSession(page), page);
  }

  async send(type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number; id: number }[]): Promise<void> {
    await this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  }

  async drag(from: { x: number; y: number }, toX: number, steps = 12): Promise<void> {
    await this.send('touchStart', [{ ...from, id: 1 }]);
    for (let i = 1; i <= steps; i++) {
      await this.send('touchMove', [{ x: from.x + ((toX - from.x) * i) / steps, y: from.y, id: 1 }]);
      await this.page.waitForTimeout(16);
    }
    await this.send('touchEnd', []);
  }
}

async function mouseDrag(page: Page, from: { x: number; y: number }, toX: number, steps = 12): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(toX, from.y, { steps });
  await page.mouse.up();
}

async function waitForBoot(page: Page): Promise<void> {
  await expect.poll(async () => (await debug(page)).rendererReady).toBe(true);
  await expect.poll(async () => (await debug(page)).glbLoaded).toBe(true);
  await page.evaluate(() => document.fonts.ready);
}

function storedSave(page: Page): Promise<{ coins: number; parts: number; levels: Record<string, { cleared: boolean; bestStars: number }>; settings: { muted: boolean } } | null> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, SAVE_KEY);
}

test('menu → level 1 → drag, fire, gates, kills → upgrade → result → retry / menu, with saved progress', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = watchProblems(page);
  await page.goto(FAST);
  await waitForBoot(page);

  // Main menu: nothing has touched audio yet, so it must still be locked (and silent, no errors).
  const start = page.getByTestId('start-btn');
  await expect(page.getByTestId('title')).toHaveText('高速打僵尸');
  await expect(start).toHaveText('开始');
  await expect(page.getByTestId('menu-level')).toHaveText('第 1 关');
  await expect(page.getByTestId('coins')).toHaveText('0');
  await expect(page.getByTestId('hud')).toBeHidden();
  expect(await debug(page)).toMatchObject({ screen: 'menu', level: 1, squadCount: 5, squadX: 0, audioUnlocked: false, audioState: 'locked', result: null });
  expect(await storedSave(page)).toBeNull();
  await page.waitForTimeout(900);
  await expectCanvasRendered(page);
  await shot(page, 'menu.png');

  const touch = await Touch.open(page);
  await touch.drag({ x: 195, y: 500 }, 315);
  expect(await page.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0]);
  expect((await debug(page)).squadX).toBe(0);

  // The first tap both starts the run and unlocks Web Audio.
  await start.tap();
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  await expect.poll(async () => (await debug(page)).audioUnlocked).toBe(true);
  await expect.poll(async () => (await debug(page)).sfxLoaded).toBe(42);
  await expect(page.getByTestId('hud')).toBeVisible();
  await expect(page.getByTestId('hud-level')).toHaveText('第 1 关');
  await expect(page.getByTestId('weapon-name')).toHaveText('手枪');

  // The 3-choice modal pauses the run and swallows drags. It can open at any moment on a slow
  // machine, so every step below answers it first and retries.
  let upgradeShot = false;
  const answerUpgrade = async (d: Debug): Promise<void> => {
    const cards = page.locator('[data-testid^="upgrade-card-"]:visible');
    await expect(cards).toHaveCount(3);
    expect(d.offer).toHaveLength(3);
    const frozen = d.distance;
    await page.waitForTimeout(400);
    expect((await debug(page)).distance).toBe(frozen);
    if (!upgradeShot) {
      await shot(page, 'upgrade.png');
      upgradeShot = true;
    }
    await page.getByTestId('upgrade-card-0').tap();
    await expect.poll(async () => (await debug(page)).screen).not.toBe('upgrade');
  };
  /** Polls `step` while playing, answering any upgrade modal in between, until it returns true. */
  const whilePlaying = async (step: (d: Debug) => Promise<boolean>, timeout = 60_000): Promise<void> => {
    await expect.poll(async () => {
      const d = await debug(page);
      if (d.screen === 'upgrade') {
        await answerUpgrade(d);
        return false;
      }
      return d.screen === 'playing' && (await step(d));
    }, { timeout, intervals: [250] }).toBe(true);
  };

  // Steer left (touch) until a 武器+1 gate (15 / 48 / 95 m) upgrades the weapon and the outfit with it …
  await whilePlaying(async (d) => {
    if (d.squadX > -1) {
      await touch.drag({ x: 260, y: 600 }, 60);
    }
    return TIERS[d.weaponId]! >= 2 && d.wornWeaponTier === TIERS[d.weaponId];
  });
  await expect(page.getByTestId('weapon-name')).not.toHaveText('手枪');

  // … then right (mouse) for the + gates.
  await whilePlaying(async (d) => {
    if (d.squadX > 0.5) {
      return true;
    }
    await mouseDrag(page, { x: 60, y: 600 }, 340);
    await page.waitForTimeout(300);
    return (await debug(page)).squadX > 0.5;
  });

  // A second finger must never teleport the squad; only the first pointer steers.
  await whilePlaying(async (d) => {
    const held = d.squadX;
    await touch.send('touchStart', [{ x: 300, y: 650, id: 1 }]);
    await touch.send('touchStart', [{ x: 300, y: 650, id: 1 }, { x: 30, y: 400, id: 2 }]);
    for (const x of [25, 20, 10]) {
      await touch.send('touchMove', [{ x: 300, y: 650, id: 1 }, { x, y: 400, id: 2 }]);
    }
    await page.waitForTimeout(150);
    await touch.send('touchEnd', [{ x: 300, y: 650, id: 1 }]);
    await touch.send('touchEnd', []);
    const after = await debug(page);
    if (after.screen !== 'playing' || after.upgradesOffered !== d.upgradesOffered) {
      return false;
    }
    expect(Math.abs(after.squadX - held)).toBeLessThan(0.3);
    return true;
  });

  // Combat: the squad auto-fires and kills walkers. The screenshot is retaken if a modal opened meanwhile.
  await whilePlaying(async (d) => {
    if (!(d.kills > 0 && d.enemiesAlive >= 4)) {
      return false;
    }
    await shot(page, 'combat.png');
    return (await debug(page)).screen === 'playing';
  }, 90_000);
  const combat = await debug(page);
  expect(combat.drawCalls).toBeGreaterThan(0);
  expect(combat.drawCalls).toBeLessThan(60);
  expect(combat.wornWeaponTier).toBe(TIERS[combat.weaponId]);

  // Play on, answering every upgrade modal, until the run ends.
  await expect.poll(async () => {
    const d = await debug(page);
    expect(d.wornWeaponTier).toBe(TIERS[d.weaponId]);
    if (d.screen === 'upgrade') {
      await answerUpgrade(d);
      return 'picked';
    }
    return d.screen;
  }, { timeout: 180_000, intervals: [250] }).toBe('result');

  const end = await debug(page);
  expect(end.upgradesOffered).toBeGreaterThanOrEqual(1);
  expect(upgradeShot).toBe(true);
  expect(end.result === 'win' || end.result === 'fail').toBe(true);
  await expect(page.getByTestId('result')).toBeVisible();
  await expect(page.getByTestId('result-title')).toHaveText(end.result === 'win' ? '胜利！' : '失败');
  await expect(page.getByTestId('retry-btn')).toBeVisible();
  expect(end.coins).toBeGreaterThan(0);
  await page.waitForTimeout(600);
  await shot(page, 'result.png');

  const saved = await storedSave(page);
  expect(saved?.coins).toBe(end.coins);
  if (end.result === 'win') {
    expect(end.stars).toBeGreaterThanOrEqual(1);
    expect(saved?.levels['1']).toMatchObject({ cleared: true, bestStars: end.stars });
  }

  // Retry starts a clean run.
  await page.getByTestId('retry-btn').tap();
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  expect(await debug(page)).toMatchObject({ squadCount: 5, upgradesOffered: 0, result: null, weaponId: 'pistol' });
  expect((await debug(page)).distance).toBeLessThan(10);

  // Back to the menu mid-run pays nothing.
  await page.getByTestId('back-btn').tap();
  await expect.poll(async () => (await debug(page)).screen).toBe('menu');
  expect((await debug(page)).coins).toBe(end.coins);

  // Progress and settings survive a reload.
  await page.getByTestId('mute-btn').tap();
  await expect.poll(async () => (await debug(page)).muted).toBe(true);
  await page.reload();
  await waitForBoot(page);
  const reloaded = await debug(page);
  expect(reloaded).toMatchObject({ screen: 'menu', coins: end.coins, muted: true, audioUnlocked: false });
  await expect(page.getByTestId('coins')).toHaveText(String(end.coins));
  if (end.result === 'win') {
    await expect(page.getByTestId('menu-stars')).toHaveAttribute('data-stars', String(end.stars));
  }
  await page.getByTestId('mute-btn').tap();
  await expect.poll(async () => (await debug(page)).muted).toBe(false);
  expect((await storedSave(page))?.settings.muted).toBe(false);

  expect(problems, problems.join('\n')).toEqual([]);
});

test('corrupt saved data falls back to a fresh save without errors', async ({ page }) => {
  const problems = watchProblems(page);
  await page.addInitScript((key) => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem(key, '{"version":1,"coins":"lots"');
    }
  }, SAVE_KEY);
  await page.goto('./');
  await waitForBoot(page);
  await expect(page.getByTestId('coins')).toHaveText('0');
  expect(await debug(page)).toMatchObject({ screen: 'menu', coins: 0, muted: false });
  expect(await storedSave(page)).toMatchObject({ coins: 0, parts: 0, levels: {} });
  await page.getByTestId('start-btn').tap();
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  expect(problems, problems.join('\n')).toEqual([]);
});

test('without WebGL the menu still works and a fallback notice is shown', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => msg.type() === 'error' && errors.push(msg.text()));
  page.on('pageerror', (err) => errors.push(err.message));
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
      if (type.startsWith('webgl')) {
        return null;
      }
      return (original as (...args: unknown[]) => unknown).call(this, type, ...rest);
    } as typeof HTMLCanvasElement.prototype.getContext;
  });

  await page.goto('./');
  await expect(page.getByTestId('webgl-fallback')).toBeVisible();
  await expect(page.getByTestId('start-btn')).toBeVisible();
  expect(await debug(page)).toMatchObject({ screen: 'menu', rendererReady: false, glbLoaded: false, drawCalls: 0 });

  await page.getByTestId('start-btn').tap();
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  await page.getByTestId('back-btn').tap();
  await expect.poll(async () => (await debug(page)).screen).toBe('menu');
  expect(errors).toEqual([]);
});

test('phones fill the screen; wide screens get a centred 9:16 stage', async ({ page }) => {
  const problems = watchProblems(page);
  await page.goto('./');
  await waitForBoot(page);
  const stage = page.locator('#app');
  expect(await stage.boundingBox()).toEqual({ x: 0, y: 0, width: 390, height: 844 });

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(async () => (await stage.boundingBox())?.width).toBeCloseTo(450, 0);
  const box = await stage.boundingBox();
  expect(box?.height).toBe(800);
  expect(box?.x).toBeCloseTo((1280 - 450) / 2, 0);
  await expect(page.getByTestId('start-btn')).toBeInViewport();
  await page.waitForTimeout(500);
  await expectCanvasRendered(page);
  await shot(page, 'desktop.png');
  expect(problems, problems.join('\n')).toEqual([]);
});

test('debug object is read-only and exposes the M1 fields', async ({ page }) => {
  await page.goto('./');
  await waitForBoot(page);
  const result = await page.evaluate(() => {
    const d = window.__ZB_DEBUG__ as unknown as Record<string, unknown>;
    try {
      d.squadX = 99;
    } catch {
      // Strict-mode assignment to a getter-only property throws; either way the value must not change.
    }
    let replaced = false;
    try {
      (window as unknown as Record<string, unknown>).__ZB_DEBUG__ = {};
      replaced = window.__ZB_DEBUG__ !== (d as unknown);
    } catch {
      replaced = false;
    }
    return { frozen: Object.isFrozen(d), squadX: d.squadX, replaced, keys: Object.keys(d) };
  });
  expect(result.frozen).toBe(true);
  expect(result.squadX).toBe(0);
  expect(result.replaced).toBe(false);
  expect(result.keys).toEqual(
    expect.arrayContaining([
      'screen', 'level', 'distance', 'squadCount', 'weaponId', 'enemiesAlive', 'gatesPassed', 'upgradesOffered',
      'result', 'audioUnlocked', 'drawCalls', 'rendererReady', 'glbLoaded',
    ]),
  );
});
