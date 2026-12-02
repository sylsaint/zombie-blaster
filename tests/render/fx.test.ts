import { Material, Vector3, type Object3D } from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HIT_FLASH_TIME, SQUASH_TIME } from '../../src/core/sim';
import type { Enemy } from '../../src/core/entities';
import { EffectsView, SHOCKWAVE_FADE, SHOCKWAVE_GROW, SHOCKWAVE_RADIUS, shockwaveRadius } from '../../src/render/effects-view';
import { enemyPose, SQUASH } from '../../src/render/enemy-pose';
import { EnemyView } from '../../src/render/enemy-view';
import { DAMAGE_NUMBER_LIFE, DamageNumbers, MAX_DAMAGE_NUMBERS, NUMBER_STYLES, numberStyle, type Ctx2D } from '../../src/render/fx-canvas';
import { FOG_RANGE, MENU_RIG, PLAY_RIG, verticalFov } from '../../src/render/game-renderer';
import { BULLET_COLORS, PALETTE } from '../../src/render/palette';
import { PARTICLE_POOL, ParticlePool } from '../../src/render/particles';
import {
  BOLT_TRAUMA,
  BOSS_KILL_TRAUMA,
  ELITE_KILL_TRAUMA,
  EXPLOSION_TRAUMA,
  SHAKE_COOLDOWN,
  SHAKE_KICK_Y,
  SHAKE_METRES,
  SHAKE_OMEGA,
  SHOCKWAVE_TRAUMA,
  Shake,
  TRAUMA_CAP,
  TRAUMA_DECAY,
  WALL_HIT_TRAUMA,
} from '../../src/render/shake';
import { CRITICAL_HZ, wallState, wallTint } from '../../src/render/wall-view';
import { emptyRun, levelRun, play } from '../helpers/data';

function fakeCtx(): Ctx2D & { texts: string[] } {
  const texts: string[] = [];
  return {
    texts,
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    globalAlpha: 1,
    textAlign: 'center',
    lineJoin: 'round',
    clearRect: () => {},
    strokeText: () => {},
    fillText: (t: string) => void texts.push(t),
    beginPath: () => {},
    fillRect: () => {},
    arc: () => {},
    fill: () => {},
  } as unknown as Ctx2D & { texts: string[] };
}

describe('AC-FX-05 · crisp micro shake', () => {
  it('uses the v0.3.2 bounds and the major-event trauma values', () => {
    expect(TRAUMA_CAP).toBe(0.45);
    expect(TRAUMA_DECAY).toBe(3.5);
    expect(SHAKE_METRES).toBe(0.1);
    expect(SHAKE_COOLDOWN).toBeCloseTo(0.22);
    expect(SHAKE_OMEGA).toBeGreaterThanOrEqual(20);
    expect(SHAKE_OMEGA).toBeLessThanOrEqual(25);
    expect(EXPLOSION_TRAUMA).toBe(0.15);
    expect(BOLT_TRAUMA).toBe(0.14);
    expect(WALL_HIT_TRAUMA).toBe(0.12);
    expect(ELITE_KILL_TRAUMA).toBe(0.22);
    expect(BOSS_KILL_TRAUMA).toBe(0.22);
    expect(SHOCKWAVE_TRAUMA).toBe(0.24);
  });

  it('raises the peak for a bigger event without restarting, and clamps at 0.45', () => {
    const shake = new Shake();
    shake.add(WALL_HIT_TRAUMA);
    shake.add(WALL_HIT_TRAUMA);
    expect(shake.trauma).toBeCloseTo(WALL_HIT_TRAUMA);
    shake.add(SHOCKWAVE_TRAUMA);
    expect(shake.trauma).toBeCloseTo(SHOCKWAVE_TRAUMA);
    shake.update(1 / 60);
    const kicked = shake.offset().x;
    expect(kicked).toBeGreaterThan(0);
    shake.add(EXPLOSION_TRAUMA);
    expect(shake.offset().x).toBeCloseTo(kicked);
    shake.update(SHAKE_COOLDOWN);
    expect(shake.trauma).toBe(0);
    shake.add(0.9);
    expect(shake.trauma).toBe(TRAUMA_CAP);
    shake.add(0.2);
    expect(shake.trauma).toBe(TRAUMA_CAP);
  });

  it('decays a full impulse to 0 within 150 ms and never reverses into a second smear', () => {
    const shake = new Shake();
    shake.add(TRAUMA_CAP);
    const xs: number[] = [];
    for (let i = 0; i < 9; i++) {
      shake.update(1 / 60);
      xs.push(shake.offset().x);
    }
    expect(shake.trauma).toBe(0);
    expect(shake.offset()).toEqual({ x: 0, y: 0 });
    expect(xs.some((x) => x > 0)).toBe(true);
    expect(xs.every((x) => x >= -1e-9)).toBe(true);
  });

  it('kicks with one low-frequency sine and stays at 0 when shake is off', () => {
    const shake = new Shake();
    shake.add(0.24);
    expect(shake.offset()).toEqual({ x: 0, y: 0 });
    shake.update(1 / 60);
    const trauma = 0.24 - TRAUMA_DECAY / 60;
    const amp = trauma * trauma * SHAKE_METRES;
    const kick = Math.sin(SHAKE_OMEGA / 60);
    expect(shake.offset().x).toBeCloseTo(amp * kick, 8);
    expect(shake.offset().y).toBeCloseTo(amp * kick * SHAKE_KICK_Y, 8);
    expect(Math.hypot(shake.offset().x, shake.offset().y)).toBeLessThanOrEqual(TRAUMA_CAP * TRAUMA_CAP * SHAKE_METRES * Math.hypot(1, SHAKE_KICK_Y) + 1e-9);
    shake.enabled = false;
    expect(shake.offset()).toEqual({ x: 0, y: 0 });
    const quiet = new Shake();
    quiet.enabled = false;
    quiet.add(0.24);
    quiet.update(1 / 60);
    expect(quiet.trauma).toBe(0);
    expect(quiet.offset()).toEqual({ x: 0, y: 0 });
  });
});

describe('AC-FX-02 · damage numbers', () => {
  it('never shows more than 30 and recycles the oldest', () => {
    const numbers = new DamageNumbers();
    expect(numbers.capacity).toBe(MAX_DAMAGE_NUMBERS);
    for (let i = 0; i < 45; i++) {
      numbers.spawn(String(i), 0, 0, 'normal');
    }
    expect(numbers.active).toBe(30);
    const ctx = fakeCtx();
    numbers.draw(ctx, 'sans-serif');
    expect(ctx.texts).toHaveLength(30);
    expect(ctx.texts).not.toContain('14');
    expect(ctx.texts).toContain('15');
    expect(ctx.texts).toContain('44');
    numbers.update(DAMAGE_NUMBER_LIFE + 0.01);
    expect(numbers.active).toBe(0);
  });

  it('colours follow the art spec (white / crit gold / element / wall red)', () => {
    expect(NUMBER_STYLES.normal.color).toBe('#FFFFFF');
    expect(NUMBER_STYLES.crit.color).toBe('#FFD166');
    expect(NUMBER_STYLES.crit.size).toBeGreaterThan(NUMBER_STYLES.normal.size);
    expect(NUMBER_STYLES.wall.color).toBe('#FF4D4F');
    expect(numberStyle('physical', false)).toBe('normal');
    expect(numberStyle('physical', true)).toBe('crit');
    expect(numberStyle('fire', false)).toBe('fire');
    expect(numberStyle('ice', true)).toBe('crit');
    expect(numberStyle('electric', false)).toBe('electric');
  });
});

describe('AC-FX-03 · hit feedback without new materials', () => {
  function enemy(): Enemy {
    const run = levelRun(1);
    play(run, 1);
    const e = run.enemies[0];
    if (!e) {
      throw new Error('no enemy spawned');
    }
    return { ...e, frozenT: 0, stunT: 0, attacking: false };
  }

  it('a fresh hit flashes at full strength for 60 ms and squashes to (1.15, 0.85)', () => {
    expect(HIT_FLASH_TIME).toBe(0.11);
    const e = { ...enemy(), flashT: HIT_FLASH_TIME, squashT: SQUASH_TIME };
    const pose = enemyPose(e, 0);
    expect(pose.flash).toBe(1);
    expect(pose.sx).toBeCloseTo(1 + SQUASH);
    expect(pose.sy).toBeCloseTo(1 - SQUASH);
    const settled = enemyPose({ ...e, flashT: 0, squashT: 0 }, 0);
    expect(settled.flash).toBe(0);
    expect(settled.sx).toBe(1);
  });

  it('a dying zombie tips backward and shrinks away; a frozen one stands still', () => {
    const dying = enemyPose({ ...enemy(), state: 'dying', deathT: 0.4 }, 1);
    expect(dying.pitch).toBeGreaterThan(0);
    expect(dying.dz).toBeLessThan(0);
    expect(dying.sx).toBeLessThan(1);
    const frozen = enemyPose({ ...enemy(), frozenT: 1 }, 1.3);
    expect(frozen).toMatchObject({ dx: 0, dy: 0, pitch: 0, roll: 0 });
  });

  it('particles share one pool of 280 and recycle the oldest', () => {
    let seed = 1;
    const pool = new ParticlePool(PARTICLE_POOL, () => ((seed = (seed * 16807) % 2147483647) / 2147483647));
    expect(pool.capacity).toBe(280);
    for (let i = 0; i < 40; i++) {
      pool.burst('explosion', 0, 1, -5);
    }
    expect(pool.active).toBe(280);
    for (let i = 0; i < 120; i++) {
      pool.update(1 / 60);
    }
    expect(pool.active).toBe(0);
  });

  describe('views keep a constant set of materials and objects', () => {
    beforeEach(() => {
      vi.stubGlobal('document', { createElement: () => ({ width: 0, height: 0, getContext: () => null }) });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    function materials(objects: readonly Object3D[]): Set<Material> {
      const set = new Set<Material>();
      for (const root of objects) {
        root.traverse((o) => {
          const m = (o as { material?: Material | Material[] }).material;
          for (const x of Array.isArray(m) ? m : m ? [m] : []) {
            set.add(x);
          }
        });
      }
      return set;
    }

    it('through a heavy combat sequence', () => {
      const run = levelRun(1, { startSkill: 'thermobaric' });
      const enemies = new EnemyView();
      const effects = new EffectsView(new ParticlePool());
      const objects = [...enemies.objects, ...effects.objects];
      const before = materials(objects);
      const count = objects.length;
      const muzzle = new Vector3(0, 1, 0.3);
      for (let i = 0; i < 600; i++) {
        play(run, 1 / 60);
        enemies.update(run.enemies, run.time);
        effects.update(run, muzzle, run.time, 1 / 60);
      }
      expect(run.kills).toBeGreaterThan(10);
      expect(enemies.objects.length + effects.objects.length).toBe(count);
      expect(materials([...enemies.objects, ...effects.objects])).toEqual(before);
    });
  });
});

describe('AC-FX-04 · combo pitch counter', () => {
  it('counts consecutive kills and resets 1.8 s after the last one', () => {
    const run = emptyRun();
    for (let i = 0; i < 9; i++) {
      const e = run.spawnEnemy('walker', { x: 0, z: -10 });
      run.damage(e, 1e6, 'physical');
    }
    const combos = run.events.flatMap((e) => (e.type === 'kill' ? [e.combo] : []));
    expect(combos).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(run.combo).toBe(9);
    play(run, 1.7);
    expect(run.combo).toBe(9);
    play(run, 0.2);
    expect(run.combo).toBe(0);
  });
});

describe('AC-FX-04 · wall states and shockwave (art spec §3)', () => {
  it('intact > 50%, damaged 25–50%, critical ≤ 25%', () => {
    expect(wallState(1)).toBe('intact');
    expect(wallState(0.51)).toBe('intact');
    expect(wallState(0.5)).toBe('damaged');
    expect(wallState(0.26)).toBe('damaged');
    expect(wallState(0.25)).toBe('critical');
    expect(wallState(0)).toBe('critical');
  });

  it('tints white / grey-red / a 2.5 Hz red pulse, with a red hit flash on top', () => {
    expect(wallTint(0.9, 0, 0)).toBe(0xffffff);
    expect(wallTint(0.4, 0, 0)).toBe(PALETTE.wallDamaged);
    expect(wallTint(0.9, 0, 0.05)).toBe(PALETTE.warning);
    expect(wallTint(0.1, 0, 0)).toBe(0xffffff);
    expect(wallTint(0.1, 0.5 / CRITICAL_HZ, 0)).toBe(0xff6b6b);
  });

  it('the shockwave grows 1 → 18 m over 0.35 s, then fades', () => {
    expect(shockwaveRadius(0)).toBe(SHOCKWAVE_RADIUS[0]);
    expect(shockwaveRadius(SHOCKWAVE_GROW)).toBe(SHOCKWAVE_RADIUS[1]);
    expect(shockwaveRadius(SHOCKWAVE_GROW + SHOCKWAVE_FADE)).toBe(18);
    expect(shockwaveRadius(SHOCKWAVE_GROW / 2)).toBeGreaterThan(9.5);
  });

  it('element tracers use the art spec bullet colours', () => {
    expect(BULLET_COLORS.physical).toBe(0xffe66d);
    expect(BULLET_COLORS.fire).toBe(0xff6b35);
    expect(BULLET_COLORS.ice).toBe(0x4cc9f0);
    expect(BULLET_COLORS.electric).toBe(0x8a7cff);
  });
});

describe('camera (art spec §1)', () => {
  it('play and menu rigs match the spec', () => {
    expect(PLAY_RIG.position.toArray()).toEqual([0, 15.8, 10.2]);
    expect(PLAY_RIG.target.toArray()).toEqual([0, 0.3, -9.7]);
    expect(PLAY_RIG.hfov).toBe(36);
    expect(MENU_RIG.position.toArray()).toEqual([0, 5.4, 7.6]);
    expect(MENU_RIG.target.toArray()).toEqual([0, 0.9, -0.5]);
    expect(MENU_RIG.hfov).toBe(32);
    expect(FOG_RANGE).toEqual([38, 105]);
  });

  it('keeps the horizontal FOV fixed on a portrait phone', () => {
    const vfov = verticalFov(36, 390 / 844);
    expect(vfov).toBeGreaterThan(36);
    const h = 2 * Math.atan(Math.tan((vfov * Math.PI) / 360) * (390 / 844));
    expect((h * 180) / Math.PI).toBeCloseTo(36);
  });
});
