import {
  CanvasTexture,
  DirectionalLight,
  Fog,
  HemisphereLight,
  MathUtils,
  PerspectiveCamera,
  Plane,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type Texture,
  type WebGLRenderer,
} from 'three';
import type { Screen } from '../core/game';
import type { LevelTheme } from '../core/level';
import type { Run } from '../core/sim';
import { GeometryCache, loadPalette } from './assets';
import { Battlefield } from './battlefield';
import { EffectsView } from './effects-view';
import { EnemyView, MODEL_HEIGHT } from './enemy-view';
import { HeroView } from './hero-view';
import { hex, mix } from './palette';
import { ParticleView, type BurstKind } from './particles';
import { cappedPixelRatio } from './renderer';
import { Shake } from './shake';
import { WallView } from './wall-view';

export interface FrameState {
  screen: Screen;
  /** Read-only view of the live run (null before the first level starts). */
  run: Run | null;
  theme: LevelTheme;
  levelIndex: number;
  /** Real seconds since boot (never frozen by hit-stop), for idle animation and shake. */
  time: number;
  /** Real frame delta. */
  dt: number;
  /** Simulation delta this frame (0 while paused, during hit-stop and level-up slow-mo). */
  simDt: number;
}

export interface CameraRig {
  position: Vector3;
  target: Vector3;
  /** Horizontal field of view in degrees; vertical FOV is derived from the aspect ratio. */
  hfov: number;
}

/**
 * docs/art/web-defense-art-spec.md §2.1, with the look-at shifted 1.5 m along −Z so the wall
 * sits nearer the bottom skill bar and more of the portrait frame shows the incoming horde.
 */
export const PLAY_RIG: CameraRig = { position: new Vector3(0, 15.8, 10.2), target: new Vector3(0, 0.3, -9.7), hfov: 36 };
/** Menu showcase on the hero at the wall's gun platform. */
export const MENU_RIG: CameraRig = { position: new Vector3(0, 5.4, 7.6), target: new Vector3(0, 0.9, -0.5), hfov: 32 };
export const FOG_RANGE: readonly [number, number] = [38, 105];

const MIN_VFOV = 30;
const MAX_VFOV = 85;

export function verticalFov(hfovDeg: number, aspect: number): number {
  const a = aspect > 0 ? aspect : 1;
  const v = 2 * MathUtils.radToDeg(Math.atan(Math.tan(MathUtils.degToRad(hfovDeg) / 2) / a));
  return MathUtils.clamp(v, MIN_VFOV, MAX_VFOV);
}

export class GameRenderer {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(50, 1, 0.1, 180);
  readonly shake = new Shake();
  private readonly battlefield = new Battlefield();
  private readonly wall = new WallView();
  private readonly hero = new HeroView();
  private readonly enemies = new EnemyView();
  private readonly particles = new ParticleView();
  private readonly effects = new EffectsView(this.particles.pool);
  private readonly hemi = new HemisphereLight(0xffffff, 0xffffff, 1.4);
  private readonly sun = new DirectionalLight(0xffffff, 2);
  private readonly fog = new Fog(0xffffff, FOG_RANGE[0], FOG_RANGE[1]);
  private readonly skyCanvas = document.createElement('canvas');
  private readonly sky: CanvasTexture;
  private readonly lookTarget = new Vector3();
  private readonly projected = new Vector3();
  private readonly muzzle = new Vector3();
  private readonly raycaster = new Raycaster();
  private readonly ndc = new Vector2();
  private readonly ground = new Plane(new Vector3(0, 1, 0), 0);
  private readonly hit = new Vector3();
  private rigBlend = 0;
  private width = 1;
  private height = 1;
  private shakeX = 0;
  private shakeY = 0;
  private _drawCalls = 0;
  private themeKey = '';
  private palette: Texture | null = null;

  constructor(private readonly renderer: WebGLRenderer) {
    this.skyCanvas.width = 4;
    this.skyCanvas.height = 256;
    this.sky = new CanvasTexture(this.skyCanvas);
    this.sky.colorSpace = SRGBColorSpace;
    this.scene.background = this.sky;
    this.scene.fog = this.fog;
    this.sun.position.set(-6, 16, 9);
    this.scene.add(this.hemi, this.sun);
    this.scene.add(this.battlefield.group, this.wall.group, this.hero.group, ...this.enemies.objects, ...this.effects.objects, this.particles.batch.mesh);
    this.applyRig(0);
  }

  get glbLoaded(): boolean {
    return this.wall.glbLoaded && this.hero.glbLoaded && this.enemies.glbLoaded;
  }

  get wallGlbLoaded(): boolean {
    return this.wall.glbLoaded;
  }

  /** Draw calls issued by the last rendered frame. */
  get drawCalls(): number {
    return this._drawCalls;
  }

  get particleCount(): number {
    return this.particles.pool.active;
  }

  get particleCensus(): { live: number; free: number; allocated: number } {
    return { live: this.particles.pool.active, free: this.particles.pool.freeCount, allocated: this.particles.pool.allocated };
  }

  get tracerCensus(): { live: number; free: number; allocated: number } {
    return this.effects.tracerCensus;
  }

  /** Loads the palette and every GLB. Resolves true when all real models replaced the placeholders. */
  async load(baseUrl: string): Promise<boolean> {
    try {
      this.palette = await loadPalette(baseUrl);
    } catch (err) {
      console.warn('[zombie-blaster] palette.png unavailable:', err);
    }
    const cache = new GeometryCache(baseUrl);
    const results = await Promise.all([
      this.wall.load(cache, this.palette),
      this.hero.load(cache, this.palette),
      this.enemies.load(cache, this.palette),
      this.effects.loadCar(cache, this.palette),
      this.effects.loadSkillProps(cache, this.palette),
      this.battlefield.loadProps(cache, this.palette),
    ]);
    return results.slice(0, 3).every(Boolean);
  }

  /** Sap cast: reticle and muzzle dip orange for 160 ms. Trauma stays untouched. */
  sapPulse(): void {
    this.effects.sapPulse();
  }

  addTrauma(amount: number): void {
    this.shake.add(amount);
  }

  recoil(): void {
    this.hero.recoil();
  }

  wallHit(): void {
    this.wall.flash();
  }

  burst(kind: BurstKind, x: number, y: number, z: number, count?: number): void {
    this.particles.pool.burst(kind, x, y, z, count);
  }

  clearTransient(): void {
    this.particles.pool.clear();
    this.shake.reset();
  }

  resize(width: number, height: number, devicePixelRatio: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.renderer.setPixelRatio(cappedPixelRatio(devicePixelRatio));
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.applyRig(this.rigBlend);
  }

  /** CSS-pixel position of a world point. */
  project(x: number, y: number, z: number): { x: number; y: number } {
    this.projected.set(x, y, z).project(this.camera);
    return { x: (this.projected.x * 0.5 + 0.5) * this.width, y: (-this.projected.y * 0.5 + 0.5) * this.height };
  }

  /** Screen position of an enemy's head, for floating numbers and HP bars. */
  projectEnemyHead(model: keyof typeof MODEL_HEIGHT, scale: number, x: number, z: number): { x: number; y: number } {
    return this.project(x, MODEL_HEIGHT[model] * scale + 0.15, z);
  }

  /** Ground point (y = 0) under a CSS-pixel position relative to the stage, or null above the horizon. */
  groundAt(px: number, py: number): { x: number; z: number } | null {
    this.ndc.set((px / this.width) * 2 - 1, -(py / this.height) * 2 + 1);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    const p = this.raycaster.ray.intersectPlane(this.ground, this.hit);
    return p ? { x: p.x, z: p.z } : null;
  }

  frame(state: FrameState): void {
    this.applyTheme(state.theme, state.levelIndex);
    const inRun = state.screen !== 'menu' && state.run !== null;
    const toPlay = inRun ? 1 : 0;
    this.rigBlend += (toPlay - this.rigBlend) * Math.min(1, state.dt * 4);
    if (Math.abs(this.rigBlend - toPlay) < 1e-3) {
      this.rigBlend = toPlay;
    }
    this.shake.update(state.dt);
    const off = this.shake.offset();
    this.shakeX = off.x;
    this.shakeY = off.y;
    this.applyRig(this.rigBlend);

    const run = inRun ? state.run : null;
    this.wall.update(run ? run.wallRatio : 1, state.time, state.dt);
    if (run) {
      const element = run.affixLevel('frost_rounds') > 0 ? 'ice' : run.affixLevel('shock_rounds') > 0 ? 'electric' : run.affixLevel('blast_rounds') > 0 ? 'fire' : 'physical';
      this.hero.setGun(run.gunLevel, element);
    }
    this.hero.update(run ? run.aimAngle : 0, state.time, state.dt, !run);
    this.hero.muzzle(this.muzzle);
    const nearest = run?.nearestEnemy() ?? null;
    const lockedId = nearest && nearest.spec.boss === 'none' && !nearest.spec.elite ? nearest.id : -1;
    this.enemies.update(run ? run.enemies : [], run ? run.time : state.time, state.screen !== 'result', {
      infinite: run?.infinite === true,
      lockedId,
    });
    this.effects.update(run, this.muzzle, state.time, state.simDt);
    this.particles.update(state.simDt > 0 || !run ? state.dt : 0);
    this.renderer.render(this.scene, this.camera);
    this._drawCalls = this.renderer.info.render.calls;
  }

  private applyTheme(theme: LevelTheme, levelIndex: number): void {
    const key = `${levelIndex}:${theme.skyTop}:${theme.skyHorizon}:${theme.sun}:${theme.hemi}`;
    if (key === this.themeKey) {
      return;
    }
    this.themeKey = key;
    const ctx = this.skyCanvas.getContext('2d');
    if (ctx) {
      const g = ctx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, hex(theme.skyTop));
      g.addColorStop(0.55, hex(mix(theme.skyTop, theme.skyHorizon, 0.45)));
      g.addColorStop(1, hex(theme.skyHorizon));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 4, 256);
      this.sky.needsUpdate = true;
    }
    this.fog.color.setHex(theme.skyHorizon);
    this.sun.color.setHex(theme.sun);
    this.sun.intensity = theme.sunIntensity;
    this.hemi.color.setHex(theme.hemi);
    this.hemi.groundColor.setHex(theme.lane);
    this.hemi.intensity = theme.hemiIntensity;
    this.battlefield.applyTheme(theme, levelIndex);
  }

  private applyRig(t: number): void {
    const e = t * t * (3 - 2 * t);
    this.camera.position.lerpVectors(MENU_RIG.position, PLAY_RIG.position, e);
    this.camera.position.x += this.shakeX;
    this.camera.position.y += this.shakeY;
    this.lookTarget.lerpVectors(MENU_RIG.target, PLAY_RIG.target, e);
    this.lookTarget.x += this.shakeX;
    this.camera.fov = verticalFov(MathUtils.lerp(MENU_RIG.hfov, PLAY_RIG.hfov, e), this.camera.aspect);
    this.camera.lookAt(this.lookTarget);
    this.camera.updateProjectionMatrix();
  }
}

