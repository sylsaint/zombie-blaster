import type { Enemy, Projectile } from '../entities';
import { p, upgradeParam, type DamageOptions, type SkillHost, type SkillImpl, type SkillState } from './types';

/**
 * 干冰弹 (ice, combat-and-skills.md §4.2): a large icicle flies in a straight line, pierces everything
 * for 180% gun damage and slows 40% for 2 s. Upgrades: +2 fanned icicles, a 1.8 s freeze, and a
 * shatter of 4 small shards from the first enemy hit.
 */
export const dryIce: SkillImpl = {
  params: ['damage_multiplier', 'slow', 'slow_time', 'speed', 'range', 'radius'],
  upgrades: {
    fan: ['extra', 'spread_deg'],
    freeze: ['freeze_time'],
    shatter: ['shards', 'damage_multiplier', 'spread_deg', 'range'],
  },

  cooldown(state: SkillState): number {
    return state.spec.cooldown;
  },

  cast(host: SkillHost, state: SkillState): boolean {
    const spec = state.spec;
    const target = host.nearestEnemy();
    if (!target) {
      return false;
    }
    const damage = host.gunDamage * p(spec, 'damage_multiplier');
    const speed = p(spec, 'speed');
    const freeze = upgradeParam(state, 'freeze', 'freeze_time');
    const hitOpts: DamageOptions = { slow: { amount: p(spec, 'slow'), time: p(spec, 'slow_time') } };
    if (freeze > 0) {
      hitOpts.freeze = freeze;
    }

    const shatter = (from: Projectile, e: Enemy): void => {
      const n = upgradeParam(state, 'shatter', 'shards');
      const spread = (upgradeParam(state, 'shatter', 'spread_deg') * Math.PI) / 180;
      const shardDamage = host.gunDamage * upgradeParam(state, 'shatter', 'damage_multiplier');
      const heading = Math.atan2(from.vx, -from.vz);
      for (let i = 0; i < n; i++) {
        const a = heading + (n > 1 ? -spread + (2 * spread * i) / (n - 1) : 0);
        host.launch({
          kind: 'ice_shard',
          element: 'ice',
          x: e.x,
          z: e.z,
          vx: Math.sin(a) * speed * 0.8,
          vz: -Math.cos(a) * speed * 0.8,
          range: upgradeParam(state, 'shatter', 'range'),
          radius: 0.2,
          damage: 0,
          hits: [e.id],
          onHit: (_pr, hit) => host.damage(hit, shardDamage, 'ice', hitOpts),
        });
      }
    };

    const { x, z } = host.muzzle;
    const heading = Math.atan2(target.x - x, -(target.z - z));
    const extra = upgradeParam(state, 'fan', 'extra');
    const spread = (upgradeParam(state, 'fan', 'spread_deg') * Math.PI) / 180;
    const angles = [heading];
    for (let i = 1; i <= extra; i++) {
      angles.push(heading + spread * Math.ceil(i / 2) * (i % 2 === 1 ? -1 : 1));
    }
    for (const a of angles) {
      let shattered = false;
      host.launch({
        kind: 'icicle',
        element: 'ice',
        x,
        z,
        vx: Math.sin(a) * speed,
        vz: -Math.cos(a) * speed,
        range: p(spec, 'range'),
        radius: p(spec, 'radius'),
        damage: 0,
        pierce: Infinity,
        onHit: (pr, e) => {
          host.damage(e, damage, 'ice', hitOpts);
          if (!shattered && state.upgrades.has('shatter')) {
            shattered = true;
            shatter(pr, e);
          }
        },
      });
    }
    host.castEvent(spec.id);
    return true;
  },
};
