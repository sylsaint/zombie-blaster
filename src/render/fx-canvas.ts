import type { Element } from '../core/config';

/** feel.md §2.2: at most 30 damage numbers on screen; a full pool reuses the oldest. */
export const MAX_DAMAGE_NUMBERS = 30;
export const DAMAGE_NUMBER_LIFE = 0.6;
export const MAX_XP_ORBS = 40;
export const XP_ORB_TIME = 0.55;

export type NumberStyle = 'normal' | 'crit' | 'fire' | 'ice' | 'electric' | 'wall' | 'info';

/** docs/art/web-defense-art-spec.md §4.3: colours and sizes per style. */
export const NUMBER_STYLES: Record<NumberStyle, { color: string; size: number }> = {
  normal: { color: '#FFFFFF', size: 20 },
  crit: { color: '#FFD166', size: 28 },
  fire: { color: '#FF7A45', size: 17 },
  ice: { color: '#5CE1E6', size: 17 },
  electric: { color: '#B388FF', size: 17 },
  wall: { color: '#FF4D4F', size: 20 },
  info: { color: '#FFD166', size: 26 },
};

export function numberStyle(element: Element, crit: boolean): NumberStyle {
  if (crit) {
    return 'crit';
  }
  return element === 'physical' ? 'normal' : element;
}

interface FloatItem {
  text: string;
  x: number;
  y: number;
  style: NumberStyle;
  t: number;
  /** Spawn order, for "reuse the oldest". */
  serial: number;
  active: boolean;
  drift: number;
}

interface Orb {
  x0: number;
  y0: number;
  t: number;
  active: boolean;
  bend: number;
}

/** Minimal 2D context surface used here, so the pools can be tested with a recording stub. */
export interface Ctx2D {
  font: string;
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineJoin: CanvasLineJoin;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  globalAlpha: number;
  clearRect(x: number, y: number, w: number, h: number): void;
  strokeText(text: string, x: number, y: number): void;
  fillText(text: string, x: number, y: number): void;
  beginPath(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  fill(): void;
}

/**
 * Fixed pool of floating damage numbers. Never allocates after construction and never holds more
 * than MAX_DAMAGE_NUMBERS (AC-FX-03), so a screen full of explosions cannot leak.
 */
export class DamageNumbers {
  private readonly items: FloatItem[] = Array.from({ length: MAX_DAMAGE_NUMBERS }, () => ({
    text: '',
    x: 0,
    y: 0,
    style: 'normal' as NumberStyle,
    t: 0,
    serial: 0,
    active: false,
    drift: 0,
  }));
  private serial = 0;

  get active(): number {
    let n = 0;
    for (const it of this.items) {
      if (it.active) {
        n++;
      }
    }
    return n;
  }

  get capacity(): number {
    return this.items.length;
  }

  get allocated(): number {
    return this.items.length;
  }

  get freeCount(): number {
    return this.items.length - this.active;
  }

  spawn(text: string, x: number, y: number, style: NumberStyle): void {
    let slot = this.items.find((it) => !it.active);
    if (!slot) {
      slot = this.items.reduce((oldest, it) => (it.serial < oldest.serial ? it : oldest));
    }
    slot.text = text;
    slot.x = x;
    slot.y = y;
    slot.style = style;
    slot.t = 0;
    slot.serial = ++this.serial;
    slot.active = true;
    slot.drift = ((this.serial * 0.618) % 1) * 2 - 1;
  }

  update(dt: number): void {
    for (const it of this.items) {
      if (it.active) {
        it.t += dt;
        if (it.t >= (it.style === 'info' ? DAMAGE_NUMBER_LIFE * 2 : DAMAGE_NUMBER_LIFE)) {
          it.active = false;
        }
      }
    }
  }

  clear(): void {
    for (const it of this.items) {
      it.active = false;
    }
  }

  draw(ctx: Ctx2D, fontFamily: string): void {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#1A1A1F';
    for (const it of this.items) {
      if (!it.active) {
        continue;
      }
      const style = NUMBER_STYLES[it.style];
      const life = it.style === 'info' ? DAMAGE_NUMBER_LIFE * 2 : DAMAGE_NUMBER_LIFE;
      const k = it.t / life;
      // Pop in (crits overshoot to 1.35×), float up, fade out over the last 40%.
      const pop = it.style === 'crit' ? 1 + 0.35 * Math.max(0, 1 - k * 5) : 1 + 0.15 * Math.max(0, 1 - k * 6);
      const size = Math.round(style.size * pop);
      ctx.font = `${size}px ${fontFamily}`;
      ctx.lineWidth = Math.max(3, size * 0.22);
      ctx.globalAlpha = k < 0.6 ? 1 : Math.max(0, 1 - (k - 0.6) / 0.4);
      const x = it.x + it.drift * 10 * k;
      const y = it.y - 34 * Math.sqrt(k);
      ctx.strokeText(it.text, x, y);
      ctx.fillStyle = style.color;
      ctx.fillText(it.text, x, y);
    }
    ctx.globalAlpha = 1;
  }
}

/** Emerald XP orbs that arc from a kill to the XP bar (art spec §4.3). */
export class XpOrbs {
  private readonly orbs: Orb[] = Array.from({ length: MAX_XP_ORBS }, () => ({ x0: 0, y0: 0, t: 0, active: false, bend: 0 }));
  private next = 0;

  get active(): number {
    return this.orbs.filter((o) => o.active).length;
  }

  spawn(x: number, y: number): void {
    const orb = this.orbs[this.next] as Orb;
    this.next = (this.next + 1) % this.orbs.length;
    orb.x0 = x;
    orb.y0 = y;
    orb.t = 0;
    orb.active = true;
    orb.bend = (x < 200 ? 1 : -1) * (60 + (this.next % 5) * 14);
  }

  update(dt: number): void {
    for (const o of this.orbs) {
      if (o.active) {
        o.t += dt;
        if (o.t >= XP_ORB_TIME) {
          o.active = false;
        }
      }
    }
  }

  clear(): void {
    for (const o of this.orbs) {
      o.active = false;
    }
  }

  draw(ctx: Ctx2D, tx: number, ty: number): void {
    for (const o of this.orbs) {
      if (!o.active) {
        continue;
      }
      const k = o.t / XP_ORB_TIME;
      const e = k * k * (3 - 2 * k);
      const cx = (o.x0 + tx) / 2 + o.bend;
      const cy = Math.min(o.y0, ty) + (o.y0 - ty) * 0.2;
      const x = (1 - e) * (1 - e) * o.x0 + 2 * (1 - e) * e * cx + e * e * tx;
      const y = (1 - e) * (1 - e) * o.y0 + 2 * (1 - e) * e * cy + e * e * ty;
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = '#06D6A0';
      ctx.beginPath();
      ctx.arc(x, y, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = '#B7FFE9';
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}

/** An over-head HP bar (elites), in stage CSS pixels. */
export interface HpBar {
  x: number;
  y: number;
  ratio: number;
}

const BAR_W = 56;
const BAR_H = 7;

export function drawBars(ctx: Ctx2D, bars: readonly HpBar[]): void {
  for (const b of bars) {
    const r = Math.min(Math.max(b.ratio, 0), 1);
    const x = Math.round(b.x - BAR_W / 2);
    const y = Math.round(b.y - BAR_H);
    ctx.fillStyle = '#1A1A1F';
    ctx.fillRect(x - 2, y - 2, BAR_W + 4, BAR_H + 4);
    ctx.fillStyle = '#4a1f24';
    ctx.fillRect(x, y, BAR_W, BAR_H);
    ctx.fillStyle = '#FF6B6B';
    ctx.fillRect(x, y, Math.round(BAR_W * r), BAR_H);
    ctx.fillStyle = '#F2C14E';
    ctx.fillRect(x, y, Math.round(BAR_W * r), 2);
  }
}

/** The 2D overlay canvas: damage numbers and XP orbs, sized to the stage in CSS pixels × DPR. */
export class FxCanvas {
  readonly numbers = new DamageNumbers();
  readonly orbs = new XpOrbs();
  private readonly ctx: CanvasRenderingContext2D | null;
  private width = 1;
  private height = 1;
  private dpr = 1;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly fontFamily: string,
  ) {
    this.ctx = canvas.getContext('2d');
  }

  resize(width: number, height: number, devicePixelRatio: number): void {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    this.dpr = Math.min(Math.max(devicePixelRatio || 1, 1), 2);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
  }

  clear(): void {
    this.numbers.clear();
    this.orbs.clear();
  }

  frame(dt: number, xpTarget: { x: number; y: number }, bars: readonly HpBar[] = []): void {
    this.numbers.update(dt);
    this.orbs.update(dt);
    const ctx = this.ctx;
    if (!ctx) {
      return;
    }
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    drawBars(ctx, bars);
    this.orbs.draw(ctx, xpTarget.x, xpTarget.y);
    this.numbers.draw(ctx, this.fontFamily);
  }
}
