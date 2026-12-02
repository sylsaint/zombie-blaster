import pistol from '../../data/weapons/pistol.json';

export interface SoldierLook {
  weaponName: string;
  /** Paths relative to the site root (public/), e.g. "assets/models/chr_soldier_a.glb". */
  bodyMesh: string;
  weaponMesh: string;
}

/** Every run starts on the tier-1 weapon (docs/design/squad-and-gates.md). */
export function startingLook(): SoldierLook {
  return {
    weaponName: pistol.weapon_name,
    bodyMesh: pistol.body_mesh_path,
    weaponMesh: pistol.weapon_mesh_path,
  };
}
