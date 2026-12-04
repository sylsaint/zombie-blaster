import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { ZbDebug } from '../../src/debug';

const SHOTS_DIR = process.env.ZB_SHOTS_DIR ?? path.resolve('test-results', 'screenshots');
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

test('AC-FX-08: 390×844 rapid fire shows short heads and fading trails', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' || (msg.type() === 'warning' && WEBGL_WARNING.test(msg.text()))) {
      problems.push(`console.${msg.type()}: ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => problems.push(`pageerror: ${err.message}`));

  await page.goto('./');
  await expect.poll(async () => (await debug(page)).dataReady).toBe(true);
  await expect.poll(async () => (await debug(page)).rendererReady).toBe(true);
  await expect.poll(async () => (await debug(page)).glbLoaded).toBe(true);

  await page.getByTestId('start-btn').tap();
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  await expect
    .poll(
      async () => {
        const d = await debug(page);
        return d.spawned > 0 && d.shotsFired >= 5 && d.time > 1.1 && d.time < 8;
      },
      { timeout: 12_000, intervals: [50] },
    )
    .toBe(true);

  const firing = await debug(page);
  expect(firing.screen).toBe('playing');
  expect(firing.drawCalls).toBeGreaterThan(0);
  expect(firing.drawCalls).toBeLessThanOrEqual(38);

  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS_DIR, 'bullet-tracer-390x844.png'), scale: 'css' });
  expect(problems, problems.join('\n')).toEqual([]);
});
