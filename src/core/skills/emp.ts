import type { Enemy } from '../entities';
import { p, upgradeParam, type SkillHost, type SkillImpl, type SkillState } from './types';

/**
 * 电磁穿刺 (electric, combat-and-skills.md §4.3): a lightning strike on a random high-HP or close
 * enemy (260% gun damage) that chains to 3 more and paralyses for 0.5 s. Upgrades: +3 chain targets
 * and +50% damage, a 2 s electric field at the strike point, and −25% cooldown / +25% crit.
 */
export const emp: SkillImpl = {
  params: ['damage_multiplier', 'chain_targets', 'chain_range', 'paralyze'],
  upgrades: {
    chain: ['chain_targets', 'damage_bonus'],
    field: ['duration', 'radius', 'dps_multiplier', 'tick'],
    overcharge: ['cooldown_reduction', 'crit_bonus'],
  },

  cooldown(state: SkillState): number {
    return state.spec.cooldown * (1 - upgradeParam(state, 'overcharge', 'cooldown_reduction'));
  },

  cast(host: SkillHost, state: SkillState): boolean {
    const spec = state.spec;
    const alive = host.aliveEnemies();
    if (alive.length === 0) {
      return false;
    }
    const target = pickTarget(alive, host.rng.next());
    const damage = host.gunDamage * p(spec, 'damage_multiplier') * (1 + upgradeParam(state, 'chain', 'damage_bonus'));
    const opts = { stun: p(spec, 'paralyze'), critBonus: upgradeParam(state, 'overcharge', 'crit_bonus') };
    host.bolt(target.x, target.z);
    const chainTargets = p(spec, 'chain_targets') + upgradeParam(state, 'chain', 'chain_targets');
    host.chain(target, chainTargets, p(spec, 'chain_range'), damage, 'electric', opts);
    host.damage(target, damage, 'electric', opts);
    if (state.upgrades.has('field')) {
      const tick = upgradeParam(state, 'field', 'tick');
      host.addZone({
        kind: 'electric',
        x: target.x,
        z: target.z,
        radius: upgradeParam(state, 'field', 'radius'),
        duration: upgradeParam(state, 'field', 'duration'),
        tick,
        damage: host.gunDamage * upgradeParam(state, 'field', 'dps_multiplier') * tick,
        element: 'electric',
      });
    }
    host.castEvent(spec.id);
    return true;
  },
};

/** "随机高血量/近身敌人": a random pick among the 3 toughest and the 3 closest to the wall. */
export function pickTarget(alive: readonly Enemy[], roll: number): Enemy {
  const byHp = [...alive].sort((a, b) => b.hp - a.hp).slice(0, 3);
  const byZ = [...alive].sort((a, b) => b.z - a.z).slice(0, 3);
  const pool = [...new Set([...byHp, ...byZ])];
  return pool[Math.min(pool.length - 1, Math.floor(roll * pool.length))] ?? (alive[0] as Enemy);
}
