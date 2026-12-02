import gatling from '../../data/weapons/gatling.json';
import pistol from '../../data/weapons/pistol.json';
import rifle from '../../data/weapons/rifle.json';
import rocket from '../../data/weapons/rocket.json';
import shotgun from '../../data/weapons/shotgun.json';
import { asObject, DataParseError, num, numArray, str } from './json';

export const WEAPON_IDS = ['pistol', 'rifle', 'shotgun', 'gatling', 'rocket'] as const;
export type WeaponId = (typeof WEAPON_IDS)[number];

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  /** 1-based upgrade tier; weapon gates step through tiers in order. */
  tier: number;
  /** Soldier body look (1 = chr_soldier_a, 2 = b, 3 = c). */
  outfitTier: number;
  damage: number;
  interval: number;
  pellets: number;
  spreadDegrees: number;
  bulletSpeed: number;
  bulletRange: number;
  pierce: number;
  explosionRadius: number;
  /** Paths relative to the site root (public/), e.g. "assets/models/chr_soldier_a.glb". */
  bodyMesh: string;
  weaponMesh: string;
  muzzleOffset: [number, number, number];
}

export interface SoldierLook {
  weaponName: string;
  bodyMesh: string;
  weaponMesh: string;
}

export function parseWeapon(raw: unknown, id: WeaponId, source = `data/weapons/${id}.json`): WeaponSpec {
  const obj = asObject(raw, source);
  const muzzle = numArray(obj, 'muzzle_offset', source, 3);
  return {
    id,
    name: str(obj, 'weapon_name', source),
    tier: num(obj, 'tier', source, { min: 1, integer: true }),
    outfitTier: num(obj, 'outfit_tier', source, { min: 1, integer: true }),
    damage: num(obj, 'damage', source, { min: 0 }),
    interval: num(obj, 'interval', source, { min: 0.01 }),
    pellets: num(obj, 'pellets', source, { min: 1, integer: true }),
    spreadDegrees: num(obj, 'spread_degrees', source, { min: 0 }),
    bulletSpeed: num(obj, 'bullet_speed', source, { min: 0.1 }),
    bulletRange: num(obj, 'bullet_range', source, { min: 0.1 }),
    pierce: num(obj, 'pierce', source, { min: 0, integer: true }),
    explosionRadius: num(obj, 'explosion_radius', source, { min: 0 }),
    bodyMesh: str(obj, 'body_mesh_path', source),
    weaponMesh: str(obj, 'weapon_mesh_path', source),
    muzzleOffset: [muzzle[0] ?? 0, muzzle[1] ?? 0, muzzle[2] ?? 0],
  };
}

const RAW: Record<WeaponId, unknown> = { pistol, rifle, shotgun, gatling, rocket };

let cache: WeaponSpec[] | null = null;

/** All weapons ordered by tier (index 0 = tier 1). */
export function allWeapons(): WeaponSpec[] {
  if (!cache) {
    const list = WEAPON_IDS.map((id) => parseWeapon(RAW[id], id)).sort((a, b) => a.tier - b.tier);
    list.forEach((w, i) => {
      if (w.tier !== i + 1) {
        throw new DataParseError(`data/weapons/${w.id}.json.tier`, `expected tiers 1..${list.length} without gaps`);
      }
    });
    cache = list;
  }
  return cache;
}

export function maxWeaponTier(): number {
  return allWeapons().length;
}

export function weaponByTier(tier: number): WeaponSpec {
  const list = allWeapons();
  const index = Math.min(Math.max(Math.floor(tier), 1), list.length) - 1;
  const weapon = list[index];
  if (!weapon) {
    throw new RangeError(`no weapon for tier ${tier}`);
  }
  return weapon;
}

export function lookFor(weapon: WeaponSpec): SoldierLook {
  return { weaponName: weapon.name, bodyMesh: weapon.bodyMesh, weaponMesh: weapon.weaponMesh };
}

/** Every run starts on the tier-1 weapon (docs/design/squad-and-gates.md). */
export function startingLook(): SoldierLook {
  return lookFor(weaponByTier(1));
}
