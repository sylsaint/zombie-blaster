import { p, upgradeParam, type SkillHost, type SkillImpl, type SkillState } from './types';

/**
 * 燃油弹 (fire, ground-only, combat-and-skills.md §4.5): a molotov bursts into a 3.2 m fire sea that
 * ticks 65% gun damage every 0.5 s for 4 s. The sea never hits airborne units. Upgrades: wider and
 * longer sea, a second bottle, and +30% damage taken by anyone standing in the flames.
 */
export const fuelBomb: SkillImpl = {
  params: ['radius', 'duration', 'tick', 'dps_multiplier', 'speed'],
  upgrades: {
    spread: ['radius_bonus', 'duration_bonus'],
    volley: ['extra'],
    vulnerable: ['vuln'],
  },

  cooldown(state: SkillState): number {
    return state.spec.cooldown;
  },

  cast(host: SkillHost, state: SkillState): boolean {
    const spec = state.spec;
    const radius = p(spec, 'radius') * (1 + upgradeParam(state, 'spread', 'radius_bonus'));
    const target = host.densestGround(radius);
    if (!target) {
      return false;
    }
    const duration = p(spec, 'duration') + upgradeParam(state, 'spread', 'duration_bonus');
    const tick = p(spec, 'tick');
    const tickDamage = host.gunDamage * p(spec, 'dps_multiplier');
    const vuln = upgradeParam(state, 'vulnerable', 'vuln');
    const bottles = 1 + upgradeParam(state, 'volley', 'extra');
    const speed = p(spec, 'speed');
    const { x, z } = host.muzzle;
    for (let i = 0; i < bottles; i++) {
      const ox = (i - (bottles - 1) / 2) * 2.4;
      const tx = Math.min(4.4, Math.max(-4.4, target.x + ox));
      const tz = target.z;
      const dx = tx - x;
      const dz = tz - z;
      const len = Math.hypot(dx, dz) || 1;
      host.launch({
        kind: 'molotov',
        element: 'fire',
        x,
        z,
        vx: (dx / len) * speed,
        vz: (dz / len) * speed,
        range: len + 1,
        radius: 0.3,
        damage: 0,
        groundOnly: true,
        target: { x: tx, z: tz },
        onHit: (pr) => {
          pr.alive = false;
          sea(pr.x, pr.z);
        },
        onExpire: (pr) => sea(pr.x, pr.z),
      });
    }
    host.castEvent(spec.id);
    return true;

    function sea(sx: number, sz: number): void {
      host.explode(sx, sz, Math.min(radius, 1.6), tickDamage, 'fire', { big: true, groundOnly: true, knockback: 0.8 });
      host.addZone({
        kind: 'fire',
        x: sx,
        z: sz,
        radius,
        duration,
        tick,
        tickDelay: tick,
        damage: tickDamage,
        element: 'fire',
        groundOnly: true,
        vuln,
      });
    }
  },
};
