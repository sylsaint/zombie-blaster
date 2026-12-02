import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { ZbDebug } from '../../src/debug';

/** `ZB_SHOTS_DIR` lets a run drop the four acceptance screenshots straight into an artifacts folder. */
const SHOTS_DIR = process.env.ZB_SHOTS_DIR ?? path.resolve('test-results', 'screenshots');
const SAVE_KEY = 'zombie-blaster.save';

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

/** Raw touch through CDP, so the Pointer Events path sees real touch pointers. */
class Touch {
  private constructor(private readonly cdp: CDPSession) {}

  static async open(page: Page): Promise<Touch> {
    return new Touch(await page.context().newCDPSession(page));
  }

  async send(type: 'touchStart' | 'touchMove' | 'touchEnd', points: { x: number; y: number; id: number }[]): Promise<void> {
    await this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  }

  async press(x: number, y: number): Promise<void> {
    await this.send('touchStart', [{ x, y, id: 1 }]);
  }

  async move(from: { x: number; y: number }, to: { x: number; y: number }, page: Page, steps = 10): Promise<void> {
    for (let i = 1; i <= steps; i++) {
      await this.send('touchMove', [{ x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps, id: 1 }]);
      await page.waitForTimeout(16);
    }
  }

  async release(): Promise<void> {
    await this.send('touchEnd', []);
  }
}

async function waitForBoot(page: Page, glb = true): Promise<void> {
  await expect.poll(async () => (await debug(page)).dataReady).toBe(true);
  if (glb) {
    await expect.poll(async () => (await debug(page)).rendererReady).toBe(true);
    await expect.poll(async () => (await debug(page)).glbLoaded).toBe(true);
    await expect.poll(async () => (await debug(page)).wallGlbLoaded).toBe(true);
  }
  await page.evaluate(() => document.fonts.ready);
}

type StoredSave = {
  version: number;
  coins: number;
  blueprints: number;
  unlocked: number;
  levels: Record<string, { cleared: boolean; bestStars: number }>;
  settings: { muted: boolean; shake: boolean };
};

function storedSave(page: Page): Promise<StoredSave | null> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  }, SAVE_KEY);
}

/** Video aid: a dot that follows touches and the mouse without catching any input. */
function showTouches(): void {
  addEventListener('DOMContentLoaded', () => {
    const dot = document.createElement('div');
    dot.style.cssText =
      'position:fixed;left:0;top:0;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:rgba(255,255,255,.35);border:3px solid #fff;box-shadow:0 0 0 2px #1a1a1f;pointer-events:none;z-index:99999;opacity:0;transition:opacity 120ms';
    document.body.append(dot);
    const move = (e: PointerEvent): void => {
      dot.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
    };
    addEventListener('pointerdown', (e) => {
      move(e);
      dot.style.opacity = '1';
    }, { capture: true, passive: true });
    addEventListener('pointermove', move, { capture: true, passive: true });
    addEventListener('pointerup', () => (dot.style.opacity = '0.4'), { capture: true, passive: true });
  });
}

/** Taps once the element's modal has finished its pop-in animation, so the tap lands where the button ends up. */
async function tapSettled(page: Page, testId: string): Promise<void> {
  const target = page.getByTestId(testId);
  await target.waitFor({ state: 'visible' });
  await page.waitForFunction(
    (id) => {
      const el = document.querySelector(`[data-testid="${id}"]`);
      const root = el?.closest('.modal, .result, [role="dialog"]') ?? el;
      return !root || root.getAnimations({ subtree: true }).every((a) => a.playState !== 'running' || a.effect?.getTiming().iterations === Infinity);
    },
    testId,
  );
  await target.tap();
}

async function setHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((h) => {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

test('AC-WEB-01~04: menu → level 1 → fire within 2 s → drag aim → 3-choice upgrade → result → saved progress', async ({ page }) => {
  test.setTimeout(360_000);
  const problems = watchProblems(page);
  if (process.env.ZB_VIDEO) {
    await page.addInitScript(showTouches);
  }
  await page.goto('./');
  await waitForBoot(page);

  // Menu: level 1 is open, 2–6 are shipped and stay locked until the previous level is cleared.
  await expect(page.getByTestId('title')).toHaveText('高速打僵尸');
  await expect(page.getByTestId('start-btn')).toHaveText('开战');
  await expect(page.getByTestId('menu-level')).toHaveText('第 1 关 · 城郊公路');
  await expect(page.getByTestId('coins')).toHaveText('0');
  await expect(page.getByTestId('hud')).toBeHidden();
  await expect(page.getByTestId('level-1')).toHaveAttribute('data-state', 'open');
  await expect(page.getByTestId('level-2')).toHaveAttribute('data-state', 'locked');
  for (const n of [3, 4, 5, 6]) {
    await expect(page.getByTestId(`level-${n}`)).toHaveAttribute('data-state', 'locked');
    await expect(page.getByTestId(`level-${n}`)).toBeDisabled();
    await expect(page.getByTestId(`level-${n}`)).toContainText('未解锁');
  }
  expect(await debug(page)).toMatchObject({ screen: 'menu', level: 1, unlocked: 1, audioUnlocked: false, audioState: 'locked', result: null, wallMax: 1000 });
  expect(await storedSave(page)).toBeNull();
  await page.waitForTimeout(900);
  await expectCanvasRendered(page);
  await shot(page, 'menu.png');

  // Touch gestures never scroll or zoom the page.
  const touch = await Touch.open(page);
  await touch.press(195, 500);
  await touch.move({ x: 195, y: 500 }, { x: 195, y: 150 }, page);
  await touch.release();
  expect(await page.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0]);
  expect(await page.evaluate(() => getComputedStyle(document.body).touchAction)).toBe('none');
  expect(await page.evaluate(() => getComputedStyle(document.body).userSelect)).toBe('none');

  // The first tap starts level 1 and unlocks Web Audio; zombies spawn and the gun fires within 2 s.
  await tapSettled(page, 'start-btn');
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  await expect.poll(async () => {
    const d = await debug(page);
    return d.spawned > 0 && d.shotsFired > 0;
  }, { timeout: 4000, intervals: [50] }).toBe(true);
  const firing = await debug(page);
  expect(firing.time).toBeLessThan(2);
  expect(firing).toMatchObject({ aimMode: 'auto', wallHp: 1000, levelUps: 0 });
  await expect(page.getByTestId('hud')).toBeVisible();
  await expect(page.getByTestId('hud-level')).toHaveText('第 1 关');
  await expect(page.getByTestId('wall-hp')).toHaveText('1000/1000');
  await expect.poll(async () => (await debug(page)).audioUnlocked).toBe(true);
  await expect.poll(async () => (await debug(page)).sfxLoaded).toBe(42);
  await expect.poll(async () => (await debug(page)).bgmPlaying).toBe(true);
  expect((await debug(page)).bgmRate).toBe(1);

  // Press and drag: the reticle takes over immediately; releasing hands control back to auto-aim.
  const shotsBefore = (await debug(page)).shotsFired;
  await touch.press(160, 300);
  await expect.poll(async () => (await debug(page)).aimMode, { timeout: 2000 }).toBe('manual');
  await expect.poll(async () => (await debug(page)).aimAngle, { timeout: 2000 }).toBeLessThan(-0.02);
  await expect.poll(async () => (await debug(page)).shotsFired, { timeout: 1000, intervals: [50] }).toBeGreaterThan(shotsBefore);
  await touch.move({ x: 160, y: 300 }, { x: 230, y: 300 }, page, 6);
  await expect.poll(async () => (await debug(page)).aimAngle, { timeout: 2000 }).toBeGreaterThan(0.02);
  await expect(page.getByTestId('drag-hint')).toHaveClass(/is-done/);
  await touch.release();
  await expect.poll(async () => (await debug(page)).aimMode).toBe('auto');

  // The first level-up arrives inside 10 s: three distinct cards, the clock stops while choosing.
  await expect.poll(async () => (await debug(page)).screen, { timeout: 20_000 }).toBe('upgrade');
  const offer = await debug(page);
  expect(offer.time).toBeLessThan(10);
  expect(offer.offer).toHaveLength(3);
  expect(new Set(offer.offer).size).toBe(3);
  await expect(page.locator('[data-testid^="upgrade-card-"]:visible')).toHaveCount(3);
  await page.waitForTimeout(300);
  const frozenAt = (await debug(page)).time;
  await page.waitForTimeout(400);
  expect((await debug(page)).time).toBe(frozenAt);
  expect((await debug(page)).timeScale).toBe(0);
  await shot(page, 'upgrade-modal.png');
  await tapSettled(page, 'upgrade-card-0');
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  expect((await debug(page)).skills.length + (await debug(page)).affixes.length).toBeGreaterThan(0);

  // A hidden tab pauses the run and suspends audio; coming back resumes.
  await setHidden(page, true);
  await expect.poll(async () => (await debug(page)).paused).toBe(true);
  const hiddenAt = (await debug(page)).time;
  await page.waitForTimeout(300);
  expect((await debug(page)).time).toBe(hiddenAt);
  await setHidden(page, false);
  await expect.poll(async () => (await debug(page)).paused).toBe(false);

  // Play on, answering every card, until the level ends. Mid-level, with skills firing into a
  // crowd, hold the reticle on the pack for the combat screenshot.
  let roulette = false;
  let combatShot = false;
  await expect.poll(async () => {
    const d = await debug(page);
    if (d.screen === 'upgrade') {
      roulette ||= d.offerSource === 'roulette';
      await tapSettled(page, 'upgrade-card-0');
      // A queued roulette or level-up opens straight after the pick, so wait for either.
      await expect.poll(async () => {
        const after = await debug(page);
        return after.screen !== 'upgrade' || after.upgradesOffered > d.upgradesOffered;
      }).toBe(true);
      return 'picked';
    }
    if (!combatShot && d.screen === 'playing' && d.skills.length >= 1 && d.enemiesAlive >= 8 && d.wave >= 3) {
      await touch.press(200, 470);
      await page.waitForTimeout(450);
      const held = await debug(page);
      if (held.screen === 'playing' && held.aimMode === 'manual') {
        await shot(page, 'combat-action.png');
        combatShot = true;
      }
      await touch.release();
    }
    return d.screen;
  }, { timeout: 300_000, intervals: [200] }).toBe('result');
  expect(combatShot).toBe(true);

  const end = await debug(page);
  expect(end.levelUps).toBeGreaterThanOrEqual(3);
  expect(end.drawCalls).toBeGreaterThan(0);
  expect(end.drawCalls).toBeLessThan(60);
  expect(end.particles).toBeLessThanOrEqual(180);
  expect(end.damageNumbers).toBeLessThanOrEqual(30);
  expect(end.trauma).toBeLessThanOrEqual(1);
  expect(end.bgmPlaying).toBe(false);
  expect(end.result === 'win' || end.result === 'fail').toBe(true);
  await expect(page.getByTestId('result')).toBeVisible();
  await expect(page.getByTestId('result-title')).toHaveText(end.result === 'win' ? '防线守住了！' : '防线失守');
  await expect(page.getByTestId('result-stars')).toHaveAttribute('data-stars', String(end.stars));
  await expect(page.getByTestId('retry-btn')).toBeVisible();
  expect(end.coins).toBeGreaterThan(0);
  if (end.result === 'win') {
    expect(roulette).toBe(true);
    expect(end.stars).toBeGreaterThanOrEqual(1);
    expect(end.unlocked).toBe(2);
    await expect(page.getByTestId('next-btn')).toBeVisible();
  } else {
    expect(end.blueprints).toBeGreaterThanOrEqual(1);
  }
  await page.waitForTimeout(1200);
  await shot(page, 'results.png');

  const saved = await storedSave(page);
  expect(saved).toMatchObject({ version: 2, coins: end.coins, blueprints: end.blueprints, unlocked: end.unlocked });
  if (end.result === 'win') {
    expect(saved?.levels['1']).toMatchObject({ cleared: true, bestStars: end.stars });
  }

  // Retry starts a clean run; leaving it from the pause panel pays nothing.
  await tapSettled(page, 'retry-btn');
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  expect(await debug(page)).toMatchObject({ wallHp: 1000, levelUps: 0, upgradesOffered: 0, result: null });
  await tapSettled(page, 'pause-btn');
  await expect.poll(async () => (await debug(page)).screen).toBe('paused');
  await expect(page.getByTestId('settings-modal')).toBeVisible();
  await tapSettled(page, 'back-btn');
  await expect.poll(async () => (await debug(page)).screen).toBe('menu');
  expect((await debug(page)).coins).toBe(end.coins);

  // Progress and settings survive a reload.
  await tapSettled(page, 'mute-btn');
  await expect.poll(async () => (await debug(page)).muted).toBe(true);
  await page.reload();
  await waitForBoot(page);
  expect(await debug(page)).toMatchObject({ screen: 'menu', coins: end.coins, blueprints: end.blueprints, unlocked: end.unlocked, muted: true, audioUnlocked: false });
  await expect(page.getByTestId('coins')).toHaveText(String(end.coins));
  if (end.result === 'win') {
    await expect(page.getByTestId('menu-stars')).toHaveAttribute('data-stars', String(end.stars));
    await expect(page.getByTestId('level-2')).toHaveAttribute('data-state', 'open');
    await tapSettled(page, 'level-2');
    await expect(page.getByTestId('menu-level')).toHaveText('第 2 关 · 废弃立交');
    expect((await debug(page)).level).toBe(2);
  }
  await tapSettled(page, 'mute-btn');
  await expect.poll(async () => (await debug(page)).muted).toBe(false);
  expect((await storedSave(page))?.settings.muted).toBe(false);

  expect(problems, problems.join('\n')).toEqual([]);
});

test('level 2 plays at speed with runners and spitters', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = watchProblems(page);
  await page.addInitScript((key) => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      const save = {
        version: 2, coins: 0, blueprints: 0, unlocked: 2, selectedLevel: 2,
        levels: { '1': { cleared: true, bestStars: 3 } }, armory: { gun: 0, wall: 0, crit: 0 }, startCore: null, settings: { muted: true, shake: true },
      };
      localStorage.setItem(key, JSON.stringify(save));
    }
  }, SAVE_KEY);
  await page.goto('./?speed=4');
  await waitForBoot(page);
  await expect(page.getByTestId('menu-level')).toHaveText('第 2 关 · 废弃立交');
  await tapSettled(page, 'start-btn');
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  await expect(page.getByTestId('hud-level')).toHaveText('第 2 关');
  await expect.poll(async () => {
    const d = await debug(page);
    if (d.screen === 'upgrade') {
      await tapSettled(page, 'upgrade-card-0');
      return false;
    }
    return d.time > 40 && d.wave >= 3;
  }, { timeout: 90_000, intervals: [200] }).toBe(true);
  expect((await debug(page)).kills).toBeGreaterThan(20);
  expect(problems, problems.join('\n')).toEqual([]);
});

test('corrupt saved data falls back to a fresh save without errors', async ({ page }) => {
  const problems = watchProblems(page);
  await page.addInitScript((key) => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem(key, '{"version":2,"coins":"lots"');
    }
  }, SAVE_KEY);
  await page.goto('./');
  await waitForBoot(page);
  await expect(page.getByTestId('coins')).toHaveText('0');
  expect(await debug(page)).toMatchObject({ screen: 'menu', coins: 0, unlocked: 1, muted: false });
  expect(await storedSave(page)).toMatchObject({ version: 2, coins: 0, unlocked: 1, levels: {} });
  await tapSettled(page, 'start-btn');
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
  await waitForBoot(page, false);
  await expect(page.getByTestId('start-btn')).toBeVisible();
  expect(await debug(page)).toMatchObject({ screen: 'menu', rendererReady: false, glbLoaded: false, drawCalls: 0 });

  await tapSettled(page, 'start-btn');
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  await tapSettled(page, 'pause-btn');
  await tapSettled(page, 'back-btn');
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
  expect(problems, problems.join('\n')).toEqual([]);
});

test('debug object is read-only and exposes the defense-line fields', async ({ page }) => {
  await page.goto('./');
  await waitForBoot(page);
  const result = await page.evaluate(() => {
    const d = window.__ZB_DEBUG__ as unknown as Record<string, unknown>;
    try {
      d.wallHp = 1;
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
    return { frozen: Object.isFrozen(d), wallHp: d.wallHp, replaced, keys: Object.keys(d) };
  });
  expect(result.frozen).toBe(true);
  expect(result.wallHp).toBe(1000);
  expect(result.replaced).toBe(false);
  expect(result.keys).toEqual(
    expect.arrayContaining([
      'screen', 'level', 'wallHp', 'wallMax', 'aimMode', 'aimAngle', 'enemiesAlive', 'spawned', 'shotsFired', 'xp', 'xpToNext',
      'upgradesOffered', 'offer', 'skills', 'affixes', 'result', 'stars', 'audioUnlocked', 'bgmPlaying', 'drawCalls', 'rendererReady', 'glbLoaded',
    ]),
  );
});
