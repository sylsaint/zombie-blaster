import { clamp, moveToward } from './math';

/** Highway geometry and squad tuning from docs/design/squad-and-gates.md. Units: metres, seconds. */
export const LANE = {
  /** Guard-rail centreline. */
  railX: 3.75,
  /** Half thickness of a rail; the inner face sits at railX - railHalf. */
  railHalf: 0.175,
} as const;

export const SQUAD = {
  startCount: 5,
  logicCap: 150,
  visibleCap: 40,
  /** Footprint radius of one soldier, so the outer ring stays off the rail. */
  soldierRadius: 0.35,
  maxLateralSpeed: 14,
  forwardSpeed: 4,
} as const;

export interface Offset2 {
  x: number;
  z: number;
}

export function formationRadius(count: number): number {
  return Math.min(0.35 * Math.sqrt(Math.max(count, 0)), 2.4);
}

export function visibleCount(count: number): number {
  return clamp(Math.floor(count), 0, SQUAD.visibleCap);
}

/** Sunflower (golden-angle) layout around the anchor, one entry per visible soldier. */
export function formationOffsets(count: number): Offset2[] {
  const visible = visibleCount(count);
  if (visible === 0) {
    return [];
  }
  if (visible === 1) {
    return [{ x: 0, z: 0 }];
  }
  const radius = formationRadius(count);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const out: Offset2[] = [];
  for (let i = 0; i < visible; i++) {
    const r = radius * Math.sqrt((i + 0.5) / visible);
    const angle = i * golden;
    out.push({ x: Math.cos(angle) * r, z: Math.sin(angle) * r });
  }
  return out;
}

/** Largest |x| the squad anchor may reach so the whole formation stays inside the rails. */
export function squadLimit(count: number): number {
  const innerFace = LANE.railX - LANE.railHalf;
  return Math.max(innerFace - formationRadius(count) - SQUAD.soldierRadius, 0);
}

export function clampSquadX(x: number, count: number): number {
  const limit = squadLimit(count);
  return clamp(x, -limit, limit);
}

/**
 * Maps a horizontal screen drag to a new target X. One full viewport width of drag
 * spans the whole movable range, on any phone aspect ratio.
 */
export function applyDrag(currentX: number, screenDx: number, viewportWidth: number, count: number): number {
  const limit = squadLimit(count);
  if (!(viewportWidth > 0) || !Number.isFinite(screenDx)) {
    return clamp(currentX, -limit, limit);
  }
  const worldDx = (screenDx / viewportWidth) * (limit * 2);
  return clamp(currentX + worldDx, -limit, limit);
}

/** Follows the drag target with the design's lateral speed cap, so a flick cannot teleport the squad. */
export function stepSquadX(currentX: number, targetX: number, dt: number, count: number): number {
  const next = moveToward(currentX, targetX, SQUAD.maxLateralSpeed * Math.max(dt, 0));
  return clampSquadX(next, count);
}
