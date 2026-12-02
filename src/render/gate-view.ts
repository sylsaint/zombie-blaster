import {
  BoxGeometry,
  CanvasTexture,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  SRGBColorSpace,
  Vector3,
  type Object3D,
} from 'three';
import { gateLabel, isBuffGate } from '../core/gates';
import type { GateSpec } from '../core/level';
import type { GateGroupState } from '../core/sim';
import { LANE } from '../core/squad';
import { hex, PALETTE } from './palette';

const INNER = LANE.railX - LANE.railHalf;
const POST_HEIGHT = 2.75;
const PANEL_BOTTOM = 0.45;
const PANEL_HEIGHT = 2.05;
/** Tilts panels back so their faces look up at the high gameplay camera. */
const PANEL_TILT = -0.32;
const VISIBLE_FAR = -78;
const VISIBLE_NEAR = 7;
const CANVAS_W = 512;
const CANVAS_H = 320;
const DISPLAY_FONT = '"ZB Display", "ZB Body", "PingFang SC", "Microsoft YaHei", sans-serif';

export function gateColor(gate: GateSpec): number {
  if (!isBuffGate(gate)) {
    return PALETTE.debuffPink;
  }
  return gate.kind === 'weapon' || gate.kind === 'fire_rate' ? PALETTE.orange : PALETTE.buffCyan;
}

function span(gate: GateSpec): [number, number] {
  switch (gate.side) {
    case 'left':
      return [-INNER, 0];
    case 'right':
      return [0, INNER];
    case 'full':
      return [-INNER, INNER];
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Paints one gate face: a translucent glowing panel in the gate's colour with the label in big
 * white display type and a thick dark outline, sized to ~60% of the panel width (art §4.1).
 */
export function paintGateFace(canvas: HTMLCanvasElement, label: string, color: number, widthMetres: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return;
  }
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  const c = hex(color);
  const glow = ctx.createLinearGradient(0, 0, 0, h);
  glow.addColorStop(0, `${c}e6`);
  glow.addColorStop(0.55, `${c}a6`);
  glow.addColorStop(1, `${c}cc`);
  roundRect(ctx, 6, 6, w - 12, h - 12, 26);
  ctx.fillStyle = glow;
  ctx.fill();
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.stroke();
  roundRect(ctx, 22, 22, w - 44, h - 44, 18);
  ctx.lineWidth = 4;
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
  ctx.stroke();

  // Narrow panels (half lane) and wide ones (full lane) both get text ~60% of the physical width.
  const targetWidth = w * (widthMetres > INNER * 1.5 ? 0.42 : 0.62);
  let size = 220;
  ctx.font = `${size}px ${DISPLAY_FONT}`;
  const measured = ctx.measureText(label).width;
  if (measured > 0) {
    size = Math.min(size * (targetWidth / measured), h * 0.72);
  }
  ctx.font = `${size}px ${DISPLAY_FONT}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;
  const cx = w / 2;
  const cy = h / 2 + size * 0.04;
  ctx.lineWidth = Math.max(10, size * 0.2);
  ctx.strokeStyle = hex(PALETTE.outline);
  ctx.strokeText(label, cx, cy + size * 0.05);
  ctx.strokeText(label, cx, cy);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(label, cx, cy);
}

interface Panel {
  mesh: Mesh;
  material: MeshBasicMaterial;
  canvas: HTMLCanvasElement;
  texture: CanvasTexture;
  gate: GateSpec;
  width: number;
}

interface GroupView {
  state: GateGroupState;
  root: Group;
  panels: Panel[];
  posts: number[];
  passedT: number;
}

/**
 * Gate groups: shared InstancedMeshes for posts and beams, plus one textured panel per gate.
 * Only groups inside the visible stretch of road are shown, so at most ~4 panels draw at once.
 */
export class GateView {
  readonly group = new Group();
  private readonly posts: InstancedMesh;
  private readonly beams: InstancedMesh;
  private views: GroupView[] = [];
  private readonly matrix = new Matrix4();
  private readonly position = new Vector3();
  private readonly quaternion = new Quaternion();
  private readonly scale = new Vector3(1, 1, 1);
  private bound: readonly GateGroupState[] | null = null;

  constructor() {
    const postGeo = new BoxGeometry(0.26, POST_HEIGHT, 0.26).translate(0, POST_HEIGHT / 2, 0);
    this.posts = new InstancedMesh(postGeo, new MeshLambertMaterial({ color: PALETTE.deepTeal }), 40);
    this.posts.instanceMatrix.setUsage(DynamicDrawUsage);
    this.posts.frustumCulled = false;
    this.posts.count = 0;
    const beamGeo = new BoxGeometry(LANE.railX * 2 + 0.3, 0.3, 0.32);
    this.beams = new InstancedMesh(beamGeo, new MeshLambertMaterial({ color: PALETTE.gearGrey }), 16);
    this.beams.instanceMatrix.setUsage(DynamicDrawUsage);
    this.beams.frustumCulled = false;
    this.beams.count = 0;
    this.group.add(this.posts, this.beams);
  }

  get objects(): Object3D[] {
    return [this.group];
  }

  /** Rebuilds the gate panels for a new run. */
  bind(groups: readonly GateGroupState[]): void {
    if (this.bound === groups) {
      return;
    }
    this.bound = groups;
    for (const v of this.views) {
      for (const p of v.panels) {
        p.texture.dispose();
        p.material.dispose();
        p.mesh.geometry.dispose();
      }
      this.group.remove(v.root);
    }
    this.views = groups.map((state) => {
      const root = new Group();
      const panels = state.gates.map((gate) => {
        const [x0, x1] = span(gate);
        const width = x1 - x0 - 0.3;
        const canvas = document.createElement('canvas');
        canvas.width = CANVAS_W;
        canvas.height = CANVAS_H;
        paintGateFace(canvas, gateLabel(gate), gateColor(gate), width);
        const texture = new CanvasTexture(canvas);
        texture.colorSpace = SRGBColorSpace;
        texture.anisotropy = 4;
        const material = new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, opacity: 1 });
        const mesh = new Mesh(new PlaneGeometry(width, PANEL_HEIGHT), material);
        mesh.position.set((x0 + x1) / 2, PANEL_BOTTOM + PANEL_HEIGHT / 2, 0);
        mesh.rotation.x = PANEL_TILT;
        root.add(mesh);
        return { mesh, material, canvas, texture, gate, width };
      });
      const xs = new Set<number>([-LANE.railX, LANE.railX]);
      if (state.gates.length > 1 && !state.gates.some((g) => g.side === 'full')) {
        xs.add(0);
      }
      root.visible = false;
      this.group.add(root);
      return { state, root, panels, posts: [...xs], passedT: 0 };
    });
  }

  /** Repaints labels, e.g. once the display web font has finished loading. */
  repaint(): void {
    for (const v of this.views) {
      for (const p of v.panels) {
        paintGateFace(p.canvas, gateLabel(p.gate), gateColor(p.gate), p.width);
        p.texture.needsUpdate = true;
      }
    }
  }

  update(distance: number, dt: number): void {
    let posts = 0;
    let beams = 0;
    for (const v of this.views) {
      const z = -(v.state.distance - distance);
      const visible = z > VISIBLE_FAR && z < VISIBLE_NEAR;
      v.root.visible = visible;
      if (!visible) {
        continue;
      }
      v.root.position.z = z;
      if (v.state.passed) {
        v.passedT += dt;
      }
      v.panels.forEach((p, i) => {
        if (!v.state.passed) {
          p.material.opacity = 1;
          p.mesh.scale.setScalar(1);
          return;
        }
        const chosen = i === v.state.chosen;
        const k = Math.min(1, v.passedT / (chosen ? 0.45 : 0.25));
        p.material.opacity = 1 - k;
        p.mesh.scale.setScalar(chosen ? 1 + 0.25 * Math.sin(k * Math.PI) : 1);
      });
      for (const x of v.posts) {
        if (posts < this.posts.instanceMatrix.count) {
          this.position.set(x, 0, z);
          this.matrix.compose(this.position, this.quaternion, this.scale);
          this.posts.setMatrixAt(posts++, this.matrix);
        }
      }
      if (beams < this.beams.instanceMatrix.count) {
        this.position.set(0, POST_HEIGHT - 0.05, z);
        this.matrix.compose(this.position, this.quaternion, this.scale);
        this.beams.setMatrixAt(beams++, this.matrix);
      }
    }
    this.posts.count = posts;
    this.beams.count = beams;
    this.posts.instanceMatrix.needsUpdate = true;
    this.beams.instanceMatrix.needsUpdate = true;
  }
}
