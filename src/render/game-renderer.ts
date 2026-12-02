import {
  CanvasTexture,
  DirectionalLight,
  Fog,
  HemisphereLight,
  MathUtils,
  PerspectiveCamera,
  Scene,
  SRGBColorSpace,
  Vector3,
  type Texture,
  type WebGLRenderer,
} from 'three';
import type { Screen } from '../core/game';
import type { Run } from '../core/sim';
import { formationRadius } from '../core/squad';
import { GeometryCache, loadPalette } from './assets';
import { EffectsView } from './effects-view';
import { EnemyView } from './enemy-view';
import { GateView } from './gate-view';
import { Highway } from './highway';
import { PALETTE, SKY } from './palette';
import { cappedPixelRatio } from './renderer';
import { SquadView } from './squad-view';

export interface FrameState {
  screen: Screen;
  /** Read-only view of the live run; the renderer never mutates it. */
  run: Run;
  /** Seconds since start, for animation phases. */
  time: number;
  dt: number;
  lateralVelocity: number;
}

interface CameraRig {
  position: Vector3;
  target: Vector3;
  /** Horizontal field of view in degrees; vertical FOV is derived from the aspect ratio. */
  hfov: number;
}

/** Gameplay framing: ~48° pitch, squad in the lower quarter, both rails always on screen. */
const PLAY_RIG: CameraRig = { position: new Vector3(0, 10, 8), target: new Vector3(0, 0, -7), hfov: 33 };
/** Menu showcase: lower and closer so the squad reads as characters, title above, button below. */
const MENU_RIG: CameraRig = { position: new Vector3(0, 4.2, 7.2), target: new Vector3(0, 0.6, -1.5), hfov: 30 };

const MIN_VFOV = 35;
const MAX_VFOV = 80;
/** feel.md: trauma caps at 1, decays 1.5/s; offset = trauma² × 0.35 m. */
const TRAUMA_DECAY = 1.5;
const SHAKE_METRES = 0.35;

export function verticalFov(hfovDeg: number, aspect: number): number {
  const a = aspect > 0 ? aspect : 1;
  const v = 2 * MathUtils.radToDeg(Math.atan(Math.tan(MathUtils.degToRad(hfovDeg) / 2) / a));
  return MathUtils.clamp(v, MIN_VFOV, MAX_VFOV);
}

function skyTexture(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, SKY.top);
    g.addColorStop(0.55, SKY.mid);
    g.addColorStop(1, SKY.horizon);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 256);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export class GameRenderer {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(50, 1, 0.1, 160);
  private readonly highway = new Highway();
  private readonly squad = new SquadView();
  private readonly enemies = new EnemyView();
  private readonly gates = new GateView();
  private readonly effects = new EffectsView();
  private readonly lookTarget = new Vector3();
  private readonly projected = new Vector3();
  private hfov = PLAY_RIG.hfov;
  private rigBlend = 0;
  private width = 1;
  private height = 1;
  private trauma = 0;
  private shakeX = 0;
  private shakeY = 0;
  private _drawCalls = 0;
  private palette: Texture | null = null;

  constructor(private readonly renderer: WebGLRenderer) {
    this.scene.background = skyTexture();
    this.scene.fog = new Fog(SKY.fog, 45, 110);

    const hemi = new HemisphereLight(PALETTE.hemiSky, PALETTE.sand, 1.45);
    this.scene.add(hemi);
    const sun = new DirectionalLight(PALETTE.sunWarm, 2.0);
    sun.position.set(-6, 14, 8);
    this.scene.add(sun);

    this.scene.add(this.highway.group, this.squad.shadows, this.squad.soldiers, ...this.enemies.meshes, ...this.gates.objects, ...this.effects.objects);
    this.applyRig(0);
  }

  get glbLoaded(): boolean {
    return this.squad.glbLoaded && this.enemies.glbLoaded;
  }

  /** Draw calls issued by the last rendered frame. */
  get drawCalls(): number {
    return this._drawCalls;
  }

  get wornWeaponTier(): number {
    return this.squad.wornTier + 1;
  }

  /** Loads the palette and every GLB. Resolves true when all real models replaced the placeholders. */
  async load(baseUrl: string): Promise<boolean> {
    try {
      this.palette = await loadPalette(baseUrl);
    } catch (err) {
      console.warn('[zombie-blaster] palette.png unavailable:', err);
    }
    const cache = new GeometryCache(baseUrl);
    const [squad, enemies] = await Promise.all([this.squad.loadLooks(cache, this.palette), this.enemies.load(cache, this.palette)]);
    return squad && enemies;
  }

  /** Repaints gate labels once the display font is ready. */
  fontsReady(): void {
    this.gates.repaint();
  }

  addTrauma(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  pulseSquad(): void {
    this.squad.pulse();
  }

  recoil(): void {
    this.squad.recoil();
  }

  resize(width: number, height: number, devicePixelRatio: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.renderer.setPixelRatio(cappedPixelRatio(devicePixelRatio));
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.applyRig(this.rigBlend);
  }

  /** CSS-pixel position of a point `height` metres above the squad centre (for the head-count tag). */
  projectSquad(run: Run, height: number): { x: number; y: number } {
    this.projected.set(run.squadX, height + formationRadius(run.count) * 0.2, 0).project(this.camera);
    return { x: (this.projected.x * 0.5 + 0.5) * this.width, y: (-this.projected.y * 0.5 + 0.5) * this.height };
  }

  frame(state: FrameState): void {
    const inRun = state.screen !== 'menu';
    const toPlay = inRun ? 1 : 0;
    this.rigBlend += (toPlay - this.rigBlend) * Math.min(1, state.dt * 4);
    if (Math.abs(this.rigBlend - toPlay) < 1e-3) {
      this.rigBlend = toPlay;
    }
    this.trauma = Math.max(0, this.trauma - TRAUMA_DECAY * state.dt);
    const shake = this.trauma * this.trauma * SHAKE_METRES;
    this.shakeX = shake * Math.sin(state.time * 71.3);
    this.shakeY = shake * Math.sin(state.time * 53.7 + 1.3);
    this.applyRig(this.rigBlend);

    const run = state.run;
    this.highway.update(run.distance);
    this.squad.update(state.time, state.dt, {
      x: run.squadX,
      count: run.count,
      marching: inRun,
      lateralVelocity: state.lateralVelocity,
      weaponTier: run.weaponTier,
    });
    this.gates.bind(run.gates);
    this.gates.group.visible = inRun;
    this.gates.update(run.distance, state.screen === 'playing' ? state.dt : 0);
    this.enemies.update(inRun ? run.enemies : [], run.distance, state.time);
    this.effects.update(inRun ? run.bullets : [], inRun ? run.explosions : [], inRun ? run.slams : [], run.distance, run.count, state.time);
    this.renderer.render(this.scene, this.camera);
    this._drawCalls = this.renderer.info.render.calls;
  }

  private applyRig(t: number): void {
    const e = t * t * (3 - 2 * t);
    this.camera.position.lerpVectors(MENU_RIG.position, PLAY_RIG.position, e);
    this.camera.position.x += this.shakeX;
    this.camera.position.y += this.shakeY;
    this.lookTarget.lerpVectors(MENU_RIG.target, PLAY_RIG.target, e);
    this.lookTarget.x += this.shakeX;
    this.hfov = MathUtils.lerp(MENU_RIG.hfov, PLAY_RIG.hfov, e);
    this.camera.fov = verticalFov(this.hfov, this.camera.aspect);
    this.camera.lookAt(this.lookTarget);
    this.camera.updateProjectionMatrix();
  }
}
