import { ELEMENTS } from '../config';
import { arr, asObject, DataParseError, num, numRecord, oneOf, param, str } from '../json';
import { armoredCar } from './armored-car';
import { dryIce } from './dry-ice';
import { emp } from './emp';
import { fuelBomb } from './fuel-bomb';
import { thermobaric } from './thermobaric';
import { tornado } from './tornado';
import type { SkillImpl, SkillSpec } from './types';

/**
 * Active skill behaviours by skills.json id. A new skill is a module implementing `SkillImpl`,
 * one line here and one entry in skills.json.
 */
export const SKILL_IMPLS: Readonly<Record<string, SkillImpl>> = {
  thermobaric,
  dry_ice: dryIce,
  emp,
  armored_car: armoredCar,
  fuel_bomb: fuelBomb,
  tornado,
};

export function skillImpl(id: string): SkillImpl {
  const impl = SKILL_IMPLS[id];
  if (!impl) {
    throw new RangeError(`no skill implementation "${id}"`);
  }
  return impl;
}

/** Parses skills.json and checks every entry against its implementation's parameter list. */
export function parseSkills(raw: unknown, source = 'skills.json', impls: Readonly<Record<string, SkillImpl>> = SKILL_IMPLS): Map<string, SkillSpec> {
  if (!Array.isArray(raw)) {
    throw new DataParseError(source, 'expected an array');
  }
  const map = new Map<string, SkillSpec>();
  raw.forEach((r, i) => {
    const path = `${source}[${i}]`;
    const o = asObject(r, path);
    const id = str(o, 'id', path);
    const impl = impls[id];
    if (!impl) {
      throw new DataParseError(`${path}.id`, `no implementation for skill "${id}"`);
    }
    if (map.has(id)) {
      throw new DataParseError(`${path}.id`, `duplicate skill "${id}"`);
    }
    const params = numRecord(o, 'params', path);
    for (const key of impl.params) {
      param(params, key, `${path}.params`);
    }
    const upgrades = arr(o, 'upgrades', path).map((u, j) => {
      const upath = `${path}.upgrades[${j}]`;
      const uo = asObject(u, upath);
      const uid = str(uo, 'id', upath);
      const required = impl.upgrades[uid];
      if (!required) {
        throw new DataParseError(`${upath}.id`, `skill "${id}" has no upgrade "${uid}"`);
      }
      const uparams = numRecord(uo, 'params', upath);
      for (const key of required) {
        param(uparams, key, `${upath}.params`);
      }
      return { id: uid, name: str(uo, 'name', upath), blurb: str(uo, 'blurb', upath), params: uparams };
    });
    map.set(id, {
      id,
      name: str(o, 'name', path),
      element: oneOf(o, 'element', ELEMENTS, path),
      cooldown: num(o, 'cooldown', path, { min: 0.1 }),
      blurb: str(o, 'blurb', path),
      params,
      upgrades,
    });
  });
  return map;
}
