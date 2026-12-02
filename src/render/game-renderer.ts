import {
  Color,
  DirectionalLight,
  Fog,
  HemisphereLight,
  MathUtils,
  PerspectiveCamera,
  Scene,
  Vector3,
  type WebGLRenderer,
} from 'three';
import type { Screen } from '../core/game';
import type { SoldierLook } from '../core/weapons';
import { Highway } from './highway';
import { PALETTE } from './palette';
import { cappedPixelRatio } from './renderer';
import { SquadView } from './squad-view';

export interface FrameState {
  screen: Screen;
  squadX: number;
  squadCount: number;
  distance: number;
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

export function verticalFov(hfovDeg: number, aspect: number): number {
  const a = aspect > 0 ? aspect : 1;
  const v = 2 * MathUtils.radToDeg(Math.atan(Math.tan(MathUtils.degToRad(hfovDeg) / 2) / a));
  return MathUtils.clamp(v, MIN_VFOV, MAX_VFOV);
}

export class GameRenderer {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(50, 1, 0.1, 160);
  private readonly highway = new Highway();
  private readonly squad = new SquadView();
  private readonly lookTarget = new Vector3();
  private hfov = PLAY_RIG.hfov;
  private rigBlend = 0;
  private width = 1;
  private height = 1;

  constructor(private readonly renderer: WebGLRenderer) {
    this.scene.background = new Color(PALETTE.fog);
    this.scene.fog = new Fog(PALETTE.fog, 40, 105);

    const hemi = new HemisphereLight(0xdff6f4, PALETTE.deepTeal, 1.35);
    this.scene.add(hemi);
    const sun = new DirectionalLight(PALETTE.sunWarm, 2.1);
    sun.position.set(-6, 14, 8);
    this.scene.add(sun);

    this.scene.add(this.highway.group, this.squad.shadows, this.squad.soldiers);
    this.applyRig(0);
  }

  get glbLoaded(): boolean {
    return this.squad.glbLoaded;
  }

  loadSquadModel(look: SoldierLook, baseUrl: string): Promise<boolean> {
    return this.squad.loadModel(look, baseUrl);
  }

  resize(width: number, height: number, devicePixelRatio: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.renderer.setPixelRatio(cappedPixelRatio(devicePixelRatio));
    this.renderer.setSize(this.width, this.height, false);
    this.camera.aspect = this.width / this.height;
    this.applyRig(this.rigBlend);
  }

  frame(state: FrameState): void {
    const toPlay = state.screen === 'playing' ? 1 : 0;
    this.rigBlend += (toPlay - this.rigBlend) * Math.min(1, state.dt * 4);
    if (Math.abs(this.rigBlend - toPlay) < 1e-3) {
      this.rigBlend = toPlay;
    }
    this.applyRig(this.rigBlend);

    this.highway.update(state.distance);
    this.squad.update(state.time, state.dt, {
      x: state.squadX,
      count: state.squadCount,
      marching: state.screen === 'playing',
      lateralVelocity: state.lateralVelocity,
    });
    this.renderer.render(this.scene, this.camera);
  }

  private applyRig(t: number): void {
    const e = t * t * (3 - 2 * t);
    this.camera.position.lerpVectors(MENU_RIG.position, PLAY_RIG.position, e);
    this.lookTarget.lerpVectors(MENU_RIG.target, PLAY_RIG.target, e);
    this.hfov = MathUtils.lerp(MENU_RIG.hfov, PLAY_RIG.hfov, e);
    this.camera.fov = verticalFov(this.hfov, this.camera.aspect);
    this.camera.lookAt(this.lookTarget);
    this.camera.updateProjectionMatrix();
  }
}
