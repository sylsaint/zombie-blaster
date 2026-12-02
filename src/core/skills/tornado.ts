import { p, upgradeParam, type SkillHost, type SkillImpl, type SkillState } from './types';

/**
 * 旋风加农 (wind, combat-and-skills.md §4.6): a tornado wanders the mid-field for 3.5 s, pulling
 * everything inside 3.5 m (ground and air) into the centre and dealing 110% gun damage per second.
 * Upgrades: wider and longer pull, a fire tornado when it crosses a fire sea, and a second tornado.
 */
export const tornado: SkillImpl = {
  params: ['radius', 'duration', 'tick', 'dps_multiplier', 'pull', 'speed'],
  upgrades: {
    gust: ['radius_bonus', 'duration_bonus'],
    inferno: ['damage_multiplier'],
    twin: ['extra'],
  },

  cooldown(state: SkillState): number {
    return state.spec.cooldown;
  },

  cast(host: SkillHost, state: SkillState): boolean {
    const spec = state.spec;
    const radius = p(spec, 'radius') * (1 + upgradeParam(state, 'gust', 'radius_bonus'));
    const origin = host.densestEnemy(radius) ?? host.nearestEnemy();
    if (!origin) {
      return false;
    }
    const duration = p(spec, 'duration') + upgradeParam(state, 'gust', 'duration_bonus');
    const tick = p(spec, 'tick');
    const damage = host.gunDamage * p(spec, 'dps_multiplier') * tick;
    const pull = p(spec, 'pull');
    const speed = p(spec, 'speed');
    const count = 1 + upgradeParam(state, 'twin', 'extra');
    // inferno's multiplier is applied by the sim when the tornado crosses a fire zone (×2).
    const flameStorm = state.upgrades.has('inferno') && upgradeParam(state, 'inferno', 'damage_multiplier') > 1;
    for (let i = 0; i < count; i++) {
      const side = count === 1 ? 0 : i === 0 ? -1 : 1;
      host.addZone({
        kind: 'tornado',
        x: Math.min(4, Math.max(-4, origin.x + side * 2.2)),
        z: Math.min(-4, origin.z),
        radius,
        duration,
        tick,
        damage,
        element: 'physical',
        pull,
        vx: (side === 0 ? 1 : side) * speed,
        vz: -speed * 0.65,
        flameStorm,
        groundOnly: false,
      });
    }
    host.castEvent(spec.id);
    return true;
  },
};
