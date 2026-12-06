import { expect, test, type Page } from '@playwright/test';
import type { ZbDebug } from '../../src/debug';
import { BOSS_BODIES } from '../../src/core/infinite/combo';
import { campaignLevelLabel, campaignWaveLabel, infiniteMenuLabel, infiniteRoundLabel } from '../../src/ui/hud-copy';

const SAVE_KEY = 'zombie-blaster.save';
const WEBGL_WARNING = /webgl|GL_INVALID|GL ERROR|THREE\./i;
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 412, height: 915 },
] as const;

type Debug = { -readonly [K in keyof ZbDebug]: ZbDebug[K] };

interface Box {
  top: number;
  right: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
}

interface TextMetrics {
  lines: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
  width: number;
  height: number;
  scrollWidth: number;
  clientWidth: number;
  whiteSpace: string;
}

interface HudMetrics {
  app: Box;
  bar: Box;
  pause: Box;
  mid: Box;
  chip: Box;
  mute: Box | null;
  pauseText: TextMetrics;
  midText: TextMetrics;
  chipText: TextMetrics;
  midContent: string;
  chipContent: string;
}

function debug(page: Page): Promise<Debug> {
  return page.evaluate(() => {
    const d = window.__ZB_DEBUG__;
    if (!d) {
      throw new Error('window.__ZB_DEBUG__ missing');
    }
    return JSON.parse(JSON.stringify(d)) as Debug;
  });
}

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

async function waitForBoot(page: Page): Promise<void> {
  await expect.poll(async () => (await debug(page)).dataReady).toBe(true);
  await expect.poll(async () => (await debug(page)).rendererReady).toBe(true);
  await expect.poll(async () => (await debug(page)).glbLoaded).toBe(true);
  await page.evaluate(() => document.fonts.ready);
}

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

function clearedSave(best: number): Record<string, unknown> {
  const levels: Record<string, { cleared: boolean; bestStars: number }> = {};
  for (let i = 1; i <= 6; i++) {
    levels[String(i)] = { cleared: true, bestStars: 3 };
  }
  return {
    version: 2,
    coins: 0,
    blueprints: 0,
    unlocked: 6,
    selectedLevel: 1,
    levels,
    armory: { gun: 0, wall: 0, crit: 0 },
    startCore: null,
    infiniteBest: best,
    settings: { muted: true, shake: false, haptics: false },
  };
}

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
}

function textFits(box: Box, text: TextMetrics, label: string): void {
  expect(text.lines, `${label} lines`).toBe(1);
  expect(text.whiteSpace, `${label} white-space`).toBe('nowrap');
  expect(text.width, `${label} text width`).toBeGreaterThan(0);
  expect(text.scrollWidth, `${label} scrollWidth`).toBeLessThanOrEqual(text.clientWidth + 1);
  expect(text.left, `${label} left`).toBeGreaterThanOrEqual(box.left - 1);
  expect(text.right, `${label} right`).toBeLessThanOrEqual(box.right + 1);
  expect(text.top, `${label} top`).toBeGreaterThanOrEqual(box.top - 1);
  expect(text.bottom, `${label} bottom`).toBeLessThanOrEqual(box.bottom + 1);
}

function expectAlignedHud(metrics: HudMetrics, safe: { top: number; right: number; left: number }): void {
  const { app, bar, pause, mid, chip, mute } = metrics;
  expect(Math.abs(pause.height - mid.height), 'pause/middle height').toBeLessThanOrEqual(1);
  expect(Math.abs(pause.height - chip.height), 'pause/round height').toBeLessThanOrEqual(1);
  expect(Math.abs(pause.top - mid.top), 'pause/middle top').toBeLessThanOrEqual(1);
  expect(Math.abs(pause.top - chip.top), 'pause/round top').toBeLessThanOrEqual(1);
  expect(Math.abs(pause.bottom - mid.bottom), 'pause/middle bottom').toBeLessThanOrEqual(1);
  expect(pause.right, 'pause overlaps middle').toBeLessThanOrEqual(mid.left + 0.5);
  expect(mid.right, 'middle overlaps round').toBeLessThanOrEqual(chip.left + 0.5);
  expect(pause.left, 'bar left').toBeGreaterThanOrEqual(bar.left - 1);
  expect(chip.right, 'bar right').toBeLessThanOrEqual(bar.right + 1);
  expect(bar.top, 'safe top').toBeGreaterThanOrEqual(safe.top + 12 - 1);
  expect(bar.left, 'safe left').toBeGreaterThanOrEqual(safe.left + 14 - 1);
  expect(chip.right, 'safe right').toBeLessThanOrEqual(app.right - safe.right - 14 + 1);
  expect(pause.left).toBeGreaterThanOrEqual(app.left - 1);
  expect(chip.right).toBeLessThanOrEqual(app.right + 1);
  if (mute) {
    expect(overlaps(pause, mute), 'pause overlaps mute').toBe(false);
    expect(overlaps(mid, mute), 'middle overlaps mute').toBe(false);
    expect(overlaps(chip, mute), 'round overlaps mute').toBe(false);
  }
  textFits(pause, metrics.pauseText, 'pause');
  textFits(chip, metrics.chipText, `round "${metrics.chipContent}"`);
  textFits(mid, metrics.midText, `middle "${metrics.midContent}"`);
}

async function readHud(page: Page, waveText: string | null, bossText: string | null): Promise<HudMetrics> {
  return page.evaluate(
    ({ waveText, bossText }) => {
      const must = (id: string): HTMLElement => {
        const el = document.querySelector(`[data-testid="${id}"]`);
        if (!(el instanceof HTMLElement)) {
          throw new Error(`missing ${id}`);
        }
        return el;
      };
      const app = document.querySelector('.app');
      const bar = document.querySelector('.hud__bar');
      if (!(app instanceof HTMLElement) || !(bar instanceof HTMLElement)) {
        throw new Error('hud shell missing');
      }
      const pause = must('pause-btn');
      const mid = must('hud-level');
      const chip = must('wave-chip');
      for (const el of [pause, mid, chip]) {
        for (const anim of el.getAnimations()) {
          anim.finish();
        }
      }
      const previousWave = chip.textContent;
      const previousMid = mid.textContent;
      if (waveText !== null) {
        chip.textContent = waveText;
      }
      if (bossText !== null) {
        mid.textContent = bossText;
      }
      const box = (el: Element): Box => {
        const r = el.getBoundingClientRect();
        return { top: r.top, right: r.right, bottom: r.bottom, left: r.left, width: r.width, height: r.height };
      };
      const textOf = (el: HTMLElement): TextMetrics => {
        const range = document.createRange();
        range.selectNodeContents(el);
        const lines = Array.from(range.getClientRects()).filter((r) => r.width > 0 || r.height > 0);
        const r = range.getBoundingClientRect();
        const style = getComputedStyle(el);
        return {
          lines: lines.length,
          top: r.top,
          right: r.right,
          bottom: r.bottom,
          left: r.left,
          width: r.width,
          height: r.height,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          whiteSpace: style.whiteSpace,
        };
      };
      const muteEl = document.querySelector('[data-testid="mute-btn"]');
      const mute = muteEl instanceof HTMLElement && getComputedStyle(muteEl).display !== 'none' ? box(muteEl) : null;
      const metrics: HudMetrics = {
        app: box(app),
        bar: box(bar),
        pause: box(pause),
        mid: box(mid),
        chip: box(chip),
        mute,
        pauseText: textOf(pause),
        midText: textOf(mid),
        chipText: textOf(chip),
        midContent: mid.textContent ?? '',
        chipContent: chip.textContent ?? '',
      };
      chip.textContent = previousWave;
      mid.textContent = previousMid;
      return metrics;
    },
    { waveText, bossText },
  );
}

async function readMenuButton(page: Page): Promise<{ box: Box; text: TextMetrics; app: Box; content: string }> {
  return page.evaluate(() => {
    const app = document.querySelector('.app');
    const el = document.querySelector('[data-testid="infinite-btn"]');
    if (!(app instanceof HTMLElement) || !(el instanceof HTMLElement)) {
      throw new Error('menu button missing');
    }
    const range = document.createRange();
    range.selectNodeContents(el);
    const lines = Array.from(range.getClientRects()).filter((r) => r.width > 0 || r.height > 0);
    const r = range.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    const a = app.getBoundingClientRect();
    const style = getComputedStyle(el);
    return {
      content: el.textContent ?? '',
      app: { top: a.top, right: a.right, bottom: a.bottom, left: a.left, width: a.width, height: a.height },
      box: { top: b.top, right: b.right, bottom: b.bottom, left: b.left, width: b.width, height: b.height },
      text: {
        lines: lines.length,
        top: r.top,
        right: r.right,
        bottom: r.bottom,
        left: r.left,
        width: r.width,
        height: r.height,
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
        whiteSpace: style.whiteSpace,
      },
    };
  });
}

test('AC-WEB-06 / AC-INF-13: top bar aligns and round or record text does not overflow', async ({ page }) => {
  test.setTimeout(180_000);
  const problems = watchProblems(page);
  await page.goto('./');
  await waitForBoot(page);
  await tapSettled(page, 'start-btn');
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  await expect(page.getByTestId('hud-level')).toHaveText(campaignLevelLabel(1));

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const safe of [
      { top: 0, right: 0, left: 0 },
      { top: 47, right: 8, left: 8 },
    ]) {
      await page.evaluate((inset) => {
        document.documentElement.style.setProperty('--safe-top', `${inset.top}px`);
        document.documentElement.style.setProperty('--safe-right', `${inset.right}px`);
        document.documentElement.style.setProperty('--safe-left', `${inset.left}px`);
      }, safe);
      const live = await readHud(page, null, null);
      expect(live.midContent).toBe(campaignLevelLabel(1));
      expect(live.chipContent).toMatch(/^波次 \d+\/\d+$/);
      expectAlignedHud(live, safe);
      const wave = await readHud(page, campaignWaveLabel(6, 6), campaignLevelLabel(6));
      expect(wave.chipContent).toBe('波次 6/6');
      expect(wave.midContent).toBe('第 6 关');
      expectAlignedHud(wave, safe);
    }
  }

  await page.addInitScript(
    ([key, raw]) => {
      if (!sessionStorage.getItem('hud-seeded')) {
        sessionStorage.setItem('hud-seeded', '1');
        localStorage.setItem(key as string, raw as string);
      }
    },
    [SAVE_KEY, JSON.stringify(clearedSave(0))] as const,
  );
  await page.goto('./');
  await waitForBoot(page);
  await expect(page.getByTestId('infinite-btn')).toHaveText(infiniteMenuLabel(true, 0));

  for (const best of [20, 38, 999, 9999]) {
    await page.evaluate(
      ([key, round]) => {
        const save = JSON.parse(localStorage.getItem(key) ?? '{}') as { infiniteBest: number };
        save.infiniteBest = round;
        localStorage.setItem(key, JSON.stringify(save));
      },
      [SAVE_KEY, best] as const,
    );
    await page.reload();
    await waitForBoot(page);
    const label = infiniteMenuLabel(true, best);
    await expect(page.getByTestId('infinite-btn')).toHaveText(label);
    await expect(page.getByTestId('infinite-btn')).not.toContainText('最高');
    await expect(page.getByTestId('infinite-btn')).not.toContainText('上限');
    for (const viewport of VIEWPORTS) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      const menu = await readMenuButton(page);
      expect(menu.content).toBe(label);
      textFits(menu.box, menu.text, label);
      expect(menu.box.left).toBeGreaterThanOrEqual(menu.app.left - 1);
      expect(menu.box.right).toBeLessThanOrEqual(menu.app.right + 1);
      expect(menu.text.right).toBeLessThanOrEqual(menu.app.right + 1);
    }
  }

  await tapSettled(page, 'infinite-btn');
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  const playing = await debug(page);
  expect(playing.mode).toBe('infinite');
  expect(playing.round).toBe(1);
  const bossName = BOSS_BODIES.find((body) => body.id === playing.bossBody)?.name ?? '';
  expect(bossName.length).toBeGreaterThan(0);
  await expect(page.getByTestId('hud-level')).toHaveText(bossName);
  await expect(page.getByTestId('wave-chip')).toHaveText(infiniteRoundLabel(1));
  await expect(page.getByTestId('hud')).not.toContainText('纪录');
  await expect(page.getByTestId('hud')).not.toContainText('最高');
  await expect(page.getByTestId('hud')).not.toContainText('上限');
  await expect(page.getByTestId('hud')).not.toContainText('→');

  const bossNames = BOSS_BODIES.map((body) => body.name);
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    for (const safe of [
      { top: 0, right: 0, left: 0 },
      { top: 47, right: 8, left: 8 },
    ]) {
      await page.evaluate((inset) => {
        document.documentElement.style.setProperty('--safe-top', `${inset.top}px`);
        document.documentElement.style.setProperty('--safe-right', `${inset.right}px`);
        document.documentElement.style.setProperty('--safe-left', `${inset.left}px`);
      }, safe);
      const live = await readHud(page, null, null);
      expect(live.midContent).toBe(bossName);
      expect(live.chipContent).toBe(infiniteRoundLabel(1));
      expectAlignedHud(live, safe);
      for (const round of [1, 38, 999, 9999]) {
        for (const name of bossNames) {
          const sample = await readHud(page, infiniteRoundLabel(round), name);
          expect(sample.chipContent).toBe(infiniteRoundLabel(round));
          expect(sample.midContent).toBe(name);
          expect(sample.chipContent).not.toMatch(/纪录|最高|上限/);
          expectAlignedHud(sample, safe);
        }
      }
    }
  }

  expect(problems, problems.join('\n')).toEqual([]);
});
