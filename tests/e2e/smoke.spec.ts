import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

interface DebugView {
  screen: 'menu' | 'playing';
  level: number;
  squadX: number;
  squadCount: number;
  rendererReady: boolean;
  glbLoaded: boolean;
}

const SHOTS_DIR = path.resolve('test-results', 'screenshots');

/** Console output that means something broke, including WebGL errors Chrome reports as warnings. */
const WEBGL_WARNING = /webgl|GL_INVALID|GL ERROR|THREE\./i;

function debug(page: Page): Promise<DebugView> {
  return page.evaluate(() => {
    const d = window.__ZB_DEBUG__;
    if (!d) {
      throw new Error('window.__ZB_DEBUG__ missing');
    }
    return {
      screen: d.screen,
      level: d.level,
      squadX: d.squadX,
      squadCount: d.squadCount,
      rendererReady: d.rendererReady,
      glbLoaded: d.glbLoaded,
    };
  });
}

/**
 * Screenshots the WebGL canvas and measures it in the page with a 2D canvas: how many distinct
 * colours it has and how many pixels differ from the first one. A blank or cleared-only canvas fails both.
 */
async function canvasStats(page: Page): Promise<{ distinct: number; variedRatio: number; width: number; height: number }> {
  const png = await page.getByTestId('game-canvas').screenshot();
  return page.evaluate(async (b64) => {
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
    const r0 = data[0] ?? 0;
    const g0 = data[1] ?? 0;
    const b0 = data[2] ?? 0;
    let varied = 0;
    const pixels = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] ?? 0;
      const g = data[i + 1] ?? 0;
      const b = data[i + 2] ?? 0;
      colours.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
      if (Math.abs(r - r0) + Math.abs(g - g0) + Math.abs(b - b0) > 24) {
        varied++;
      }
    }
    return { distinct: colours.size, variedRatio: varied / pixels, width: bitmap.width, height: bitmap.height };
  }, png.toString('base64'));
}

async function expectCanvasRendered(page: Page): Promise<void> {
  const stats = await canvasStats(page);
  expect(stats.width).toBeGreaterThan(300);
  expect(stats.height).toBeGreaterThan(600);
  expect(stats.distinct, `distinct colours ${JSON.stringify(stats)}`).toBeGreaterThan(60);
  expect(stats.variedRatio, `pixels differing from the corner ${JSON.stringify(stats)}`).toBeGreaterThan(0.2);
}

/** Real touch drag through CDP, so the Pointer Events path sees pointerType "touch". */
async function touchDrag(page: Page, from: { x: number; y: number }, toX: number, steps = 12): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from.x, y: from.y, id: 1 }] });
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((toX - from.x) * i) / steps;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: from.y, id: 1 }] });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

async function mouseDrag(page: Page, from: { x: number; y: number }, toX: number, steps = 12): Promise<void> {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(toX, from.y, { steps });
  await page.mouse.up();
}

test('menu → level 1 → drag → back to menu on a portrait phone', async ({ page }) => {
  mkdirSync(SHOTS_DIR, { recursive: true });
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' || (msg.type() === 'warning' && WEBGL_WARNING.test(msg.text()))) {
      problems.push(`console.${msg.type()}: ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));
  page.on('requestfailed', (req) => problems.push(`requestfailed: ${req.url()} ${req.failure()?.errorText ?? ''}`));

  await page.goto('./');

  await expect.poll(async () => (await debug(page)).rendererReady).toBe(true);
  await expect.poll(async () => (await debug(page)).glbLoaded).toBe(true);
  await page.evaluate(() => document.fonts.ready);

  const canvas = page.getByTestId('game-canvas');
  await expect(canvas).toBeVisible();
  expect(await canvas.evaluate((c: HTMLCanvasElement) => c.getContext('webgl2') !== null)).toBe(true);

  // Main menu
  const start = page.getByTestId('start-btn');
  await expect(page.getByTestId('title')).toHaveText('高速打僵尸');
  await expect(start).toBeVisible();
  await expect(start).toHaveText('开始');
  await expect(page.getByTestId('menu-level')).toHaveText('第 1 关');
  await expect(page.getByTestId('hud')).toBeHidden();
  expect(await debug(page)).toMatchObject({ screen: 'menu', level: 1, squadCount: 5, squadX: 0 });

  // Let the entrance animations settle before the screenshot.
  await page.waitForTimeout(900);
  await expectCanvasRendered(page);
  await page.screenshot({ path: path.join(SHOTS_DIR, 'menu.png') });

  // The page itself must never scroll, even when the user drags on the menu.
  await touchDrag(page, { x: 195, y: 500 }, 195 + 120);
  expect(await page.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0]);
  expect((await debug(page)).squadX).toBe(0);

  // Start level 1
  await start.tap();
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  await expect(page.getByTestId('menu')).toBeHidden();
  await expect(page.getByTestId('hud')).toBeVisible();
  await expect(page.getByTestId('hud-level')).toHaveText('第 1 关');
  await expect(page.getByTestId('squad-count')).toHaveText('5');
  await expect(page.getByTestId('back-btn')).toBeVisible();

  // Camera eases from the menu shot to the gameplay shot.
  await page.waitForTimeout(1200);
  await expectCanvasRendered(page);

  // Touch drag right moves the squad right.
  const before = (await debug(page)).squadX;
  await touchDrag(page, { x: 120, y: 560 }, 300);
  await expect.poll(async () => (await debug(page)).squadX).toBeGreaterThan(before + 1);
  const afterTouch = (await debug(page)).squadX;

  // Mouse drag left moves it back past centre.
  await mouseDrag(page, { x: 330, y: 560 }, 40);
  await expect.poll(async () => (await debug(page)).squadX).toBeLessThan(afterTouch - 1.5);
  const afterMouse = (await debug(page)).squadX;
  expect(afterMouse).toBeLessThan(0);
  expect(await page.evaluate(() => [window.scrollX, window.scrollY])).toEqual([0, 0]);

  // Settle on a slightly-left position so the screenshot shows the squad off-centre.
  await page.waitForTimeout(500);
  await expectCanvasRendered(page);
  await page.screenshot({ path: path.join(SHOTS_DIR, 'level1.png') });

  // Back to the menu
  await page.getByTestId('back-btn').tap();
  await expect.poll(async () => (await debug(page)).screen).toBe('menu');
  await expect(page.getByTestId('menu')).toBeVisible();
  await expect(page.getByTestId('hud')).toBeHidden();
  await expect(start).toBeVisible();
  expect(await debug(page)).toMatchObject({ screen: 'menu', squadX: 0, squadCount: 5 });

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
  expect(await debug(page)).toMatchObject({ screen: 'menu', rendererReady: false, glbLoaded: false });

  await page.getByTestId('start-btn').tap();
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  await page.getByTestId('back-btn').tap();
  await expect.poll(async () => (await debug(page)).screen).toBe('menu');
  expect(errors).toEqual([]);
});

test('debug object is read-only', async ({ page }) => {
  await page.goto('./');
  await expect.poll(async () => (await debug(page)).rendererReady).toBe(true);
  const result = await page.evaluate(() => {
    const d = window.__ZB_DEBUG__ as unknown as Record<string, unknown>;
    try {
      d.squadX = 99;
    } catch {
      // Strict-mode assignment to a getter-only property throws; either way the value must not change.
    }
    return { frozen: Object.isFrozen(d), squadX: d.squadX };
  });
  expect(result.frozen).toBe(true);
  expect(result.squadX).toBe(0);
});
