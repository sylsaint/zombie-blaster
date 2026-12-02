import type { GateSpec } from './level';
import { SQUAD } from './squad';
import { maxWeaponTier } from './weapons';

/** Weapon gate at max tier turns into this much extra damage (squad-and-gates.md). */
export const MAX_TIER_DAMAGE_BONUS = 0.2;

export interface SquadStats {
  count: number;
  weaponTier: number;
  /** Sum of damage bonuses, e.g. 0.2 = +20%. */
  damageBonus: number;
  fireRateBonus: number;
}

export interface GateOutcome {
  stats: SquadStats;
  /** Change in soldier count. */
  delta: number;
  buff: boolean;
  /** An add/multiply gate that could not add anyone because the squad is at the 150 cap. */
  full: boolean;
  weaponChanged: boolean;
  /** Floating text shown when the gate fires, e.g. "+10", "已满", "武器+1". */
  text: string;
}

export function isBuffGate(gate: GateSpec): boolean {
  switch (gate.kind) {
    case 'add':
    case 'multiply':
    case 'weapon':
    case 'fire_rate':
      return gate.amount > 0;
    case 'subtract':
    case 'divide':
      return false;
  }
}

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

/** The big number painted on the gate panel. */
export function gateLabel(gate: GateSpec): string {
  switch (gate.kind) {
    case 'add':
      return `+${fmt(gate.amount)}`;
    case 'subtract':
      return `-${fmt(gate.amount)}`;
    case 'multiply':
      return `×${fmt(gate.amount)}`;
    case 'divide':
      return `÷${fmt(gate.amount)}`;
    case 'weapon':
      return `武器+${fmt(gate.amount)}`;
    case 'fire_rate':
      return `射速+${fmt(Math.round(gate.amount * 100))}%`;
  }
}

/**
 * The gate a squad centred at `x` passes through. Left covers x < 0 and right covers x >= 0,
 * so an idle squad on the centre line takes the right gate. A full-width gate always applies.
 */
export function pickGate(gates: readonly GateSpec[], x: number): GateSpec | null {
  const full = gates.find((g) => g.side === 'full');
  if (full) {
    return full;
  }
  const side = x < 0 ? 'left' : 'right';
  return gates.find((g) => g.side === side) ?? null;
}

function clampCount(n: number): number {
  return Math.max(0, Math.min(Math.floor(n), SQUAD.logicCap));
}

/** Pure gate effect. Never mutates `stats`. */
export function applyGate(stats: SquadStats, gate: GateSpec): GateOutcome {
  const next: SquadStats = { ...stats };
  const buff = isBuffGate(gate);
  let full = false;
  let weaponChanged = false;
  let text = gateLabel(gate);

  switch (gate.kind) {
    case 'add':
      next.count = clampCount(stats.count + gate.amount);
      full = stats.count >= SQUAD.logicCap;
      break;
    case 'multiply':
      next.count = clampCount(stats.count * gate.amount);
      full = stats.count >= SQUAD.logicCap;
      break;
    case 'subtract':
      next.count = clampCount(stats.count - gate.amount);
      break;
    case 'divide':
      next.count = stats.count <= 0 ? 0 : Math.max(1, Math.floor(stats.count / Math.max(gate.amount, 1)));
      break;
    case 'weapon': {
      const max = maxWeaponTier();
      const steps = Math.max(1, Math.round(gate.amount));
      const raised = Math.min(stats.weaponTier + steps, max);
      const overflow = stats.weaponTier + steps - raised;
      next.weaponTier = raised;
      weaponChanged = raised !== stats.weaponTier;
      if (overflow > 0) {
        next.damageBonus = stats.damageBonus + MAX_TIER_DAMAGE_BONUS * overflow;
        if (!weaponChanged) {
          text = `伤害+${Math.round(MAX_TIER_DAMAGE_BONUS * overflow * 100)}%`;
        }
      }
      break;
    }
    case 'fire_rate':
      next.fireRateBonus = stats.fireRateBonus + gate.amount;
      break;
  }
  if (full) {
    text = '已满';
  }
  return { stats: next, delta: next.count - stats.count, buff, full, weaponChanged, text };
}
