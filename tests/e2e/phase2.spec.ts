import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import type { ZbDebug } from '../../src/debug';
import { BOSS_BODIES } from '../../src/core/infinite/combo';

const SHOTS_DIR = process.env.ZB_SHOTS_DIR ?? path.resolve('test-results', 'screenshots');
const SAVE_KEY = 'zombie-blaster.save';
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

function clearedLevels(upTo: number): Record<string, { cleared: boolean; bestStars: number }> {
  const levels: Record<string, { cleared: boolean; bestStars: number }> = {};
  for (let i = 1; i <= upTo; i++) {
    levels[String(i)] = { cleared: true, bestStars: 3 };
  }
  return levels;
}

async function seed(page: Page, save: unknown): Promise<void> {
  await page.addInitScript(
    ([key, raw]) => {
      if (!sessionStorage.getItem('seeded')) {
        sessionStorage.setItem('seeded', '1');
        localStorage.setItem(key as string, raw as string);
      }
    },
    [SAVE_KEY, JSON.stringify(save)] as const,
  );
}

/** Answers upgrade cards until `done` is true. Returns the debug snapshot that satisfied it. */
async function pump(page: Page, done: (d: Debug) => boolean | Promise<boolean>, timeout: number): Promise<Debug> {
  let snap: Debug | null = null;
  await expect
    .poll(
      async () => {
        const d = await debug(page);
        snap = d;
        if (d.screen === 'upgrade') {
          await tapSettled(page, 'upgrade-card-0');
          return false;
        }
        if (d.screen === 'result') {
          return true;
        }
        return done(d);
      },
      { timeout, intervals: [40] },
    )
    .toBe(true);
  return snap ?? (await debug(page));
}

test('six levels unlock, the armory persists, and a reload keeps both', async ({ page }) => {
  test.setTimeout(90_000);
  const problems = watchProblems(page);
  await seed(page, {
    version: 2,
    coins: 800,
    blueprints: 30,
    unlocked: 6,
    selectedLevel: 1,
    levels: clearedLevels(6),
    armory: { gun: 0, wall: 0, crit: 0 },
    startCore: 'thermobaric',
    settings: { muted: true, shake: true },
  });
  await page.goto('./');
  await waitForBoot(page);
  for (const n of [1, 2, 3, 4, 5, 6]) {
    await expect(page.getByTestId(`level-${n}`)).toHaveAttribute('data-state', 'open');
    await expect(page.getByTestId(`level-${n}`)).toBeEnabled();
  }
  await expect(page.getByTestId('level-3')).not.toContainText('即将开放');
  await shot(page, 'level-select.png');
  await tapSettled(page, 'level-6');
  await expect(page.getByTestId('menu-level')).toHaveText('第 6 关 · 末日收费站');
  await tapSettled(page, 'level-1');

  const before = (await debug(page)).coins;
  await tapSettled(page, 'armory-wall');
  await expect.poll(async () => (await debug(page)).coins).toBe(before - 60);
  await expect(page.getByTestId('armory-wall')).toContainText('Lv.1');
  await shot(page, 'armory.png');

  await tapSettled(page, 'start-btn');
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  expect((await debug(page)).wallMax).toBe(1150);
  await tapSettled(page, 'pause-btn');
  await tapSettled(page, 'back-btn');
  await expect.poll(async () => (await debug(page)).screen).toBe('menu');

  await page.reload();
  await waitForBoot(page);
  expect(await debug(page)).toMatchObject({ unlocked: 6, coins: before - 60 });
  await expect(page.getByTestId('armory-wall')).toContainText('Lv.1');
  await expect(page.getByTestId('level-6')).toHaveAttribute('data-state', 'open');
  await tapSettled(page, 'level-4');
  await expect(page.getByTestId('menu-level')).toHaveText('第 4 关 · 夜间高速');
  expect(problems, problems.join('\n')).toEqual([]);
});

test('level 3 mini-boss telegraphs, then stuns after the charge', async ({ page }) => {
  test.setTimeout(200_000);
  const problems = watchProblems(page);
  await seed(page, {
    version: 2,
    coins: 0,
    blueprints: 0,
    unlocked: 6,
    selectedLevel: 3,
    levels: clearedLevels(2),
    armory: { gun: 4, wall: 20, crit: 0 },
    startCore: null,
    settings: { muted: true, shake: false },
  });
  await page.goto('./?speed=2&grant=dry_ice&drill=iron');
  await waitForBoot(page);
  await tapSettled(page, 'start-btn');
  let shotBoss = false;
  let shotTelegraph = false;
  let shotStun = false;
  let sawTelegraph = false;
  let sawStun = false;
  let sawRage = false;
  const seenKinds = new Set<string>();
  await pump(page, async (d) => {
    if (d.screen !== 'playing') {
      return false;
    }
    if (d.bossWindupKind) {
      seenKinds.add(d.bossWindupKind);
    }
    if ((d.bossWindupKind === 'rock' || d.bossWindupKind === 'charge') && d.bossWindup >= 0.3) {
      sawTelegraph = true;
      if (!shotTelegraph) {
        shotTelegraph = true;
        // Freeze across the shot. At 2× a blocking screenshot can outlast the
        // charge windup and the stun window before the poll looks again.
        await page.evaluate(() => {
          (window as Window & { __ZB_HOLD__?: boolean }).__ZB_HOLD__ = true;
        });
        await shot(page, 'level3-telegraph.png');
        await page.evaluate(() => {
          (window as Window & { __ZB_HOLD__?: boolean }).__ZB_HOLD__ = false;
        });
      }
    }
    if (d.bossPhase >= 1 && !shotBoss) {
      shotBoss = true;
      // A slow canvas screenshot must not stall the poll: at 2× the charge
      // telegraph is gone in under a second of real time.
      void shot(page, 'level3-boss.png');
    }
    if (d.bossVulnerable) {
      sawStun = true;
      if (!shotStun) {
        shotStun = true;
        await page.evaluate(() => {
          (window as Window & { __ZB_HOLD__?: boolean }).__ZB_HOLD__ = true;
        });
        await shot(page, 'level3-stun.png');
        await page.evaluate(() => {
          (window as Window & { __ZB_HOLD__?: boolean }).__ZB_HOLD__ = false;
        });
      }
    }
    if (d.bossRage && Math.abs(d.bgmRate - 1.08) < 0.001) {
      sawRage = true;
    }
    return sawTelegraph && sawStun && sawRage;
  }, 180_000);
  expect(sawTelegraph, `no ground telegraph while the mini-boss was winding up (saw ${[...seenKinds].join(',') || 'none'})`).toBe(true);
  expect(sawStun, 'the charge never left the boss stunned').toBe(true);
  expect(sawRage, 'rage did not raise the battle BGM').toBe(true);
  expect(problems, problems.join('\n')).toEqual([]);
});

test('level 4 shows flyers, bombers and the armored car', async ({ page }) => {
  test.setTimeout(120_000);
  const problems = watchProblems(page);
  await seed(page, {
    version: 2,
    coins: 0,
    blueprints: 0,
    unlocked: 6,
    selectedLevel: 4,
    levels: clearedLevels(3),
    armory: { gun: 14, wall: 18, crit: 8 },
    startCore: null,
    settings: { muted: true, shake: false },
  });
  await page.goto('./?speed=4&grant=armored_car,thermobaric');
  await waitForBoot(page);
  await tapSettled(page, 'start-btn');
  let sawAir = false;
  let sawBomber = false;
  let sawRam = false;
  let shotCrowd = false;
  let shotCar = false;
  const end = await pump(page, async (d) => {
    if (d.screen !== 'playing') {
      return false;
    }
    sawAir ||= d.airAlive > 0;
    sawBomber ||= d.bombersAlive > 0;
    if (d.rams > 0) {
      sawRam = true;
      if (!shotCar) {
        shotCar = true;
        await shot(page, 'armored-car.png');
      }
    }
    if (sawAir && sawBomber && !shotCrowd) {
      shotCrowd = true;
      await shot(page, 'level4-flyers-bombers.png');
    }
    return sawAir && sawBomber && sawRam;
  }, 90_000);
  expect(end.screen === 'playing' || (sawAir && sawBomber && sawRam)).toBe(true);
  expect(sawAir).toBe(true);
  expect(sawBomber).toBe(true);
  expect(sawRam).toBe(true);
  expect(problems, problems.join('\n')).toEqual([]);
});

test('level 5 opens on the toxic industrial theme with elemental zombies', async ({ page }) => {
  test.setTimeout(90_000);
  const problems = watchProblems(page);
  await seed(page, {
    version: 2,
    coins: 0,
    blueprints: 0,
    unlocked: 6,
    selectedLevel: 5,
    levels: clearedLevels(4),
    armory: { gun: 14, wall: 18, crit: 8 },
    startCore: 'thermobaric',
    settings: { muted: true, shake: false },
  });
  await page.goto('./?speed=4&grant=dry_ice,fuel_bomb');
  await waitForBoot(page);
  await expect(page.getByTestId('menu-level')).toHaveText('第 5 关 · 化工园区');
  await tapSettled(page, 'start-btn');
  const mid = await pump(page, (d) => d.wave >= 2 && d.time > 13, 70_000);
  expect(mid.screen).toBe('playing');
  await page.waitForTimeout(400);
  await shot(page, 'level5-elemental.png');
  expect(problems, problems.join('\n')).toEqual([]);
});

test('level 6 chapter boss reaches a rage phase and speeds the BGM', async ({ page }) => {
  test.setTimeout(220_000);
  const problems = watchProblems(page);
  await seed(page, {
    version: 2,
    coins: 0,
    blueprints: 0,
    unlocked: 6,
    selectedLevel: 6,
    levels: clearedLevels(5),
    armory: { gun: 18, wall: 20, crit: 12 },
    startCore: 'thermobaric',
    settings: { muted: true, shake: false },
  });
  await page.goto('./?speed=4&grant=dry_ice,emp,armored_car&drill=mutant');
  await waitForBoot(page);
  await tapSettled(page, 'start-btn');
  const spawned = await pump(page, (d) => d.bossPhase >= 1, 180_000);
  expect(spawned.screen, 'died before the chapter boss').toBe('playing');
  // Freeze the sim for the intro shot. At 4× a blocking screenshot otherwise finishes the boss
  // before the next poll looks for rage. The rage assertion itself is unchanged.
  await page.evaluate(() => {
    (window as Window & { __ZB_HOLD__?: boolean }).__ZB_HOLD__ = true;
  });
  await shot(page, 'level6-boss.png');
  await page.evaluate(() => {
    (window as Window & { __ZB_HOLD__?: boolean }).__ZB_HOLD__ = false;
  });
  const rage = await pump(page, (d) => d.bossPhase >= 2 && d.bgmRate > 1, 90_000);
  expect(rage.screen, 'died before boss rage').toBe('playing');
  expect(rage.bossRage).toBe(true);
  expect(rage.bgmRate).toBeCloseTo(1.08);
  expect(rage.bossWindupKind === '' || rage.bossWindup >= 0).toBe(true);
  await shot(page, 'level6-rage.png');
  expect(problems, problems.join('\n')).toEqual([]);
});

test('the first upgrade shows a gun affix and a skill, then lightning falls from the sky', async ({ page }) => {
  test.setTimeout(60_000);
  const problems = watchProblems(page);
  await page.goto('./?grant=emp&hold=bolt');
  await waitForBoot(page);
  await tapSettled(page, 'start-btn');
  // `hold=bolt` freezes the sim once the pillar is in its bright window (after the 120 ms charge).
  await expect
    .poll(async () => {
      const d = await debug(page);
      return d.screen === 'playing' && d.bolts > 0 && d.boltAge >= 0.18 && d.boltAge <= 0.28;
    }, { timeout: 20_000, intervals: [30] })
    .toBe(true);
  await shot(page, 'lightning-strike.png');
  await page.evaluate(() => {
    (window as Window & { __ZB_RELEASE_HOLD__?: boolean }).__ZB_RELEASE_HOLD__ = true;
  });
  await expect.poll(async () => (await debug(page)).screen, { timeout: 20_000 }).toBe('upgrade');
  const offer = (await debug(page)).offer;
  const quality = ['affix:burst', 'affix:volley', 'affix:split'];
  expect(offer.some((id) => quality.includes(id))).toBe(true);
  expect(offer.some((id) => id.startsWith('skill:'))).toBe(true);
  await shot(page, 'upgrade-gun-and-skill.png');
  const gunIndex = Math.max(0, offer.findIndex((id) => quality.includes(id)));
  await tapSettled(page, `upgrade-card-${gunIndex}`);
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  await expect.poll(async () => (await debug(page)).gunLevel).toBeGreaterThan(0);
  await page.waitForTimeout(700);
  await shot(page, 'gun-barrage.png');
  expect(problems, problems.join('\n')).toEqual([]);
});

test('a first clear says the bonus is included in the coin total', async ({ page }) => {
  test.setTimeout(150_000);
  const problems = watchProblems(page);
  await seed(page, {
    version: 2,
    coins: 0,
    blueprints: 0,
    unlocked: 1,
    selectedLevel: 1,
    levels: {},
    armory: { gun: 10, wall: 20, crit: 8 },
    startCore: null,
    settings: { muted: true, shake: false },
  });
  await page.goto('./?speed=8&grant=thermobaric,dry_ice');
  await waitForBoot(page);
  await tapSettled(page, 'start-btn');
  const end = await pump(page, () => false, 120_000);
  expect(end.screen).toBe('result');
  expect(end.result).toBe('win');
  await expect(page.getByTestId('result-rewards')).toContainText(/金币 \+\d+（含首通 \+\d+）/);
  await shot(page, 'results-first-clear.png');
  expect(end.bolts).toBe(0);
  expect(end.zones).toBe(0);
  expect(problems, problems.join('\n')).toEqual([]);
});

test('infinite mode stays locked until level 6 is cleared, then starts from the menu', async ({ page }) => {
  test.setTimeout(60_000);
  const problems = watchProblems(page);
  await page.goto('./');
  await waitForBoot(page);
  const locked = page.getByTestId('infinite-btn');
  await expect(locked).toHaveAttribute('data-state', 'locked');
  await expect(locked).toHaveAttribute('title', '通关第 6 关后解锁');
  await tapSettled(page, 'infinite-btn');
  await expect(page.getByText('通关第 6 关后解锁')).toBeVisible();
  expect((await debug(page)).screen).toBe('menu');
  expect((await debug(page)).mode).toBe('campaign');

  await seed(page, {
    version: 2,
    coins: 0,
    blueprints: 0,
    unlocked: 6,
    selectedLevel: 1,
    levels: { ...clearedLevels(5), '6': { cleared: true, bestStars: 1 } },
    armory: { gun: 0, wall: 0, crit: 0 },
    startCore: null,
    settings: { muted: true, shake: true, haptics: false },
  });
  await page.goto('./?speed=4');
  await waitForBoot(page);
  const open = page.getByTestId('infinite-btn');
  await expect(open).toHaveAttribute('data-state', 'open');
  await tapSettled(page, 'infinite-btn');
  await expect.poll(async () => (await debug(page)).screen).toBe('playing');
  const playing = await debug(page);
  expect(playing.mode).toBe('infinite');
  expect(playing.round).toBe(1);
  expect(playing.grunts).toBeLessThanOrEqual(144);
  expect(playing.enemyPoolAllocated).toBeGreaterThan(0);
  expect(playing.bulletPoolAllocated).toBeGreaterThan(0);
  expect(playing.enemyPoolOff).toBe(0);
  expect(playing.bulletPoolOff).toBe(0);
  expect(playing.drawCalls).toBeGreaterThan(0);
  expect(playing.drawCalls).toBeLessThanOrEqual(38);
  expect(playing.perfTemperatureC).toBeNull();
  expect(playing.perfBatteryPercent).toBeNull();
  await expect(page.getByTestId('wave-chip')).toHaveText('第 1 轮');
  const bossName = BOSS_BODIES.find((body) => body.id === playing.bossBody)?.name ?? '';
  expect(bossName.length).toBeGreaterThan(0);
  await expect(page.getByTestId('hud-level')).toHaveText(bossName);
  await expect(page.getByTestId('hud-level')).not.toContainText('→');
  const modules = playing.bossModules.split(',').filter((id) => id.length > 0);
  expect(modules.length === 2 || modules.length === 3).toBe(true);
  expect(modules.includes('SK-CHARGE') && modules.includes('SK-DIVE')).toBe(false);
  expect(['highway_boss', 'acid_boss', 'iron_boss', 'skyraker_boss', 'twin_boss', 'mutant_boss']).toContain(playing.bossBody);
  await tapSettled(page, 'pause-btn');
  await tapSettled(page, 'back-btn');
  await expect.poll(async () => (await debug(page)).screen).toBe('menu');
  expect((await debug(page)).infiniteBest).toBeGreaterThanOrEqual(1);
  await page.reload();
  await waitForBoot(page);
  await expect(page.getByTestId('infinite-btn')).toHaveText(/^无限模式 · 纪录 \d+ 轮$/);
  await expect(page.getByTestId('infinite-btn')).not.toContainText('最高');
  expect(problems, problems.join('\n')).toEqual([]);
});
