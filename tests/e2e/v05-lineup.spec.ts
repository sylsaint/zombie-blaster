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

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.getByTestId('game-canvas').screenshot({ path: path.join(SHOTS_DIR, name) });
}

test('v0.5 soldier and the eight grunts are on screen within the draw-call budget', async ({ page }) => {
  const problems: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error' || (msg.type() === 'warning' && WEBGL_WARNING.test(msg.text()))) {
      problems.push(`console.${msg.type()}: ${msg.text()}`);
    }
  });
  page.on('pageerror', (err) => problems.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 400) {
      problems.push(`HTTP ${res.status()}: ${res.url()}`);
    }
  });

  await page.goto('./?lineup=v05');
  await expect.poll(async () => (await debug(page)).glbLoaded).toBe(true);
  await page.waitForTimeout(400);
  await shot(page, 'v05-soldier-a.png');

  await page.getByTestId('start-btn').tap();
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  await expect.poll(async () => (await debug(page)).spawned).toBeGreaterThanOrEqual(8);
  await page.waitForTimeout(300);
  const playing = await debug(page);
  expect(playing.gunLevel).toBe(0);
  expect(playing.drawCalls).toBeGreaterThan(0);
  expect(playing.drawCalls).toBeLessThanOrEqual(38);
  await shot(page, 'v05-grunts.png');
  expect(problems, problems.join('\n')).toEqual([]);
});

test('gun stacks 2 and 4 wear soldier b and c', async ({ page }) => {
  await page.goto('./?lineup=v05&gun=2');
  await expect.poll(async () => (await debug(page)).glbLoaded).toBe(true);
  await page.getByTestId('start-btn').tap();
  await expect.poll(async () => (await debug(page)).gunLevel).toBe(2);
  await page.waitForTimeout(300);
  expect((await debug(page)).drawCalls).toBeLessThanOrEqual(38);
  await shot(page, 'v05-soldier-b.png');

  await page.goto('./?lineup=v05&gun=4');
  await expect.poll(async () => (await debug(page)).glbLoaded).toBe(true);
  await page.getByTestId('start-btn').tap();
  await expect.poll(async () => (await debug(page)).gunLevel).toBe(4);
  await page.waitForTimeout(300);
  expect((await debug(page)).drawCalls).toBeLessThanOrEqual(38);
  await shot(page, 'v05-soldier-c.png');
});
