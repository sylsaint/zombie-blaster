import type { Projectile } from '../entities';
import { p, upgradeParam, type SkillHost, type SkillImpl, type SkillState } from './types';

/**
 * 温压弹 (fire, combat-and-skills.md §4.1): a big fireball flies at the densest cluster and explodes
 * for 300% gun damage with strong knock-back. Upgrades: bigger/stronger blast, a lingering fire
 * ring, and a piercing fireball whose blast throws out small fireballs.
 */
export const thermobaric: SkillImpl = {
  params: ['damage_multiplier', 'radius', 'speed', 'knockback'],
  upgrades: {
    blast: ['radius_bonus', 'damage_bonus'],
    fire_ring: ['duration', 'dps_multiplier', 'tick'],
    super_split: ['pierce', 'fragments', 'fragment_radius', 'fragment_damage_multiplier', 'fragment_range'],
  },

  cooldown(state: SkillState): number {
    return state.spec.cooldown;
  },

  cast(host: SkillHost, state: SkillState): boolean {
    const spec = state.spec;
    const radius = p(spec, 'radius') * (1 + upgradeParam(state, 'blast', 'radius_bonus'));
    const target = host.densestEnemy(radius);
    if (!target) {
      return false;
    }
    const damage = host.gunDamage * p(spec, 'damage_multiplier') * (1 + upgradeParam(state, 'blast', 'damage_bonus'));
    const knockback = p(spec, 'knockback');
    const speed = p(spec, 'speed');

    const fragments = (x: number, z: number, heading: number): void => {
      const n = upgradeParam(state, 'super_split', 'fragments');
      const reach = upgradeParam(state, 'super_split', 'fragment_range');
      const fragRadius = upgradeParam(state, 'super_split', 'fragment_radius');
      const fragDamage = host.gunDamage * upgradeParam(state, 'super_split', 'fragment_damage_multiplier');
      for (let i = 0; i < n; i++) {
        const a = heading + ((i - (n - 1) / 2) * 0.9 + host.rng.range(-0.25, 0.25));
        const dist = reach * host.rng.range(0.65, 1);
        const pop = (pr: Projectile): void => {
          host.explode(pr.x, pr.z, fragRadius, fragDamage, 'fire', { knockback: knockback * 0.5 });
          pr.alive = false;
        };
        host.launch({
          kind: 'ember',
          element: 'fire',
          x,
          z,
          vx: Math.sin(a) * speed * 0.7,
          vz: -Math.cos(a) * speed * 0.7,
          range: dist + 0.5,
          radius: 0.25,
          damage: 0,
          target: { x: x + Math.sin(a) * dist, z: z - Math.cos(a) * dist },
          onHit: (pr) => pop(pr),
          onExpire: pop,
        });
      }
    };

    const blast = (pr: Projectile): void => {
      host.explode(pr.x, pr.z, radius, damage, 'fire', { knockback, big: true });
      if (state.upgrades.has('fire_ring')) {
        const tick = upgradeParam(state, 'fire_ring', 'tick');
        host.addZone({
          kind: 'fire',
          x: pr.x,
          z: pr.z,
          radius,
          duration: upgradeParam(state, 'fire_ring', 'duration'),
          tick,
          damage: host.gunDamage * upgradeParam(state, 'fire_ring', 'dps_multiplier') * tick,
          element: 'fire',
        });
      }
      if (state.upgrades.has('super_split')) {
        fragments(pr.x, pr.z, Math.atan2(pr.vx, -pr.vz));
      }
    };

    const { x, z } = host.muzzle;
    const dx = target.x - x;
    const dz = target.z - z;
    const len = Math.hypot(dx, dz) || 1;
    host.launch({
      kind: 'fireball',
      element: 'fire',
      x,
      z,
      vx: (dx / len) * speed,
      vz: (dz / len) * speed,
      range: 40,
      radius: 0.55,
      damage: 0,
      pierce: upgradeParam(state, 'super_split', 'pierce'),
      target: { x: target.x, z: target.z },
      homingId: target.id,
      onHit: (pr) => {
        blast(pr);
        if (pr.pierce > 0) {
          // Carry on straight through the crowd for one more blast.
          pr.target = null;
          pr.homingId = -1;
          pr.range = pr.traveled + 6;
        }
      },
      onExpire: blast,
    });
    host.castEvent(spec.id);
    return true;
  },
};
