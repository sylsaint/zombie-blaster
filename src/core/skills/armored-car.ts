import { p, upgradeParam, type SkillHost, type SkillImpl, type SkillState } from './types';

/**
 * 装甲车 (physical, ground-only, combat-and-skills.md §4.4): a heavy car rams one lane of ground
 * zombies for 320% gun damage, knocks them back and stuns them for 1 s. Airborne 变异飞尸 are
 * skipped. Upgrades: a convoy (up to 3 cars), a 3 s tar-fire trail, and a wider, harder ram.
 */
export const armoredCar: SkillImpl = {
  params: ['damage_multiplier', 'speed', 'width', 'knockback', 'stun'],
  upgrades: {
    convoy: ['extra', 'gap', 'x_offset'],
    tar: ['spacing', 'duration', 'dps_multiplier', 'tick', 'radius'],
    widen: ['width_bonus', 'damage_bonus'],
  },

  cooldown(state: SkillState): number {
    return state.spec.cooldown;
  },

  cast(host: SkillHost, state: SkillState): boolean {
    const spec = state.spec;
    const anchor = host.densestGround(4);
    if (!anchor) {
      return false;
    }
    const width = p(spec, 'width') * (1 + upgradeParam(state, 'widen', 'width_bonus'));
    const damage = host.gunDamage * p(spec, 'damage_multiplier') * (1 + upgradeParam(state, 'widen', 'damage_bonus'));
    const cars = Math.min(3, 1 + upgradeParam(state, 'convoy', 'extra'));
    const speed = p(spec, 'speed');
    const knockback = p(spec, 'knockback');
    const stun = p(spec, 'stun');
    const gap = upgradeParam(state, 'convoy', 'gap');
    const xOffset = upgradeParam(state, 'convoy', 'x_offset') || 1.7;
    const tar = state.upgrades.has('tar');
    const tick = upgradeParam(state, 'tar', 'tick');
    for (let i = 0; i < cars; i++) {
      const spread = cars === 1 ? 0 : (i - (cars - 1) / 2) * xOffset;
      const x = Math.min(4.2, Math.max(-4.2, anchor.x + spread));
      host.launch({
        kind: 'ram',
        element: 'physical',
        x,
        z: host.muzzle.z,
        vx: 0,
        vz: -speed,
        range: 36,
        radius: width / 2,
        damage: 0,
        pierce: Infinity,
        groundOnly: true,
        delay: i * gap,
        knockback,
        trail: tar
          ? {
              spacing: upgradeParam(state, 'tar', 'spacing'),
              next: upgradeParam(state, 'tar', 'spacing'),
              duration: upgradeParam(state, 'tar', 'duration'),
              radius: upgradeParam(state, 'tar', 'radius'),
              tick,
              damage: host.gunDamage * upgradeParam(state, 'tar', 'dps_multiplier') * tick,
            }
          : null,
        onHit: (_pr, e) => {
          if (e.spec.category === 'air') {
            return;
          }
          host.damage(e, damage, 'physical', { knockback, stun });
        },
      });
    }
    host.castEvent(spec.id);
    return true;
  },
};
