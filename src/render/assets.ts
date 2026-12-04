import {
  BufferGeometry,
  Mesh,
  MeshLambertMaterial,
  NearestFilter,
  SRGBColorSpace,
  TextureLoader,
  type Texture,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Palette UV plus the hard-edge normal. `uv1` / TEXCOORD_1 is the old VAT column.
 * v0.5 bodies are static and the crowd still moves by the procedural instance pose,
 * so that attribute is dropped instead of blocking on a rebake.
 */
const KEEP_ATTRIBUTES = ['position', 'normal', 'uv'];

/**
 * The shared 256×256 palette every GLB is UV-mapped onto (docs/art/web-asset-migration.md §1):
 * sRGB, nearest filtering, no mipmaps, and flipY off to match the glTF UV convention.
 */
export async function loadPalette(baseUrl: string): Promise<Texture> {
  const texture = await new TextureLoader().loadAsync(`${baseUrl}assets/textures/palette.png`);
  configurePalette(texture);
  return texture;
}

export function configurePalette(texture: Texture): Texture {
  texture.colorSpace = SRGBColorSpace;
  texture.magFilter = NearestFilter;
  texture.minFilter = NearestFilter;
  texture.generateMipmaps = false;
  texture.flipY = false;
  texture.needsUpdate = true;
  return texture;
}

export function paletteMaterial(map: Texture | null, fallbackColor: number): MeshLambertMaterial {
  return new MeshLambertMaterial({ map, color: map ? 0xffffff : fallbackColor, flatShading: true });
}

function cleaned(geometry: BufferGeometry): BufferGeometry {
  for (const name of Object.keys(geometry.attributes)) {
    if (!KEEP_ATTRIBUTES.includes(name)) {
      geometry.deleteAttribute(name);
    }
  }
  return geometry;
}

/** All meshes of a GLB baked into one geometry in model space (Y up, feet at the origin, facing −Z). */
export async function loadGeometry(loader: GLTFLoader, url: string): Promise<BufferGeometry> {
  const gltf = await loader.loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const parts: BufferGeometry[] = [];
  gltf.scene.traverse((obj) => {
    if (obj instanceof Mesh) {
      parts.push(cleaned((obj.geometry as BufferGeometry).clone().applyMatrix4(obj.matrixWorld)));
    }
  });
  if (parts.length === 0) {
    throw new Error(`${url}: GLB has no mesh`);
  }
  return parts.length === 1 && parts[0] ? parts[0] : mergeParts(parts);
}

/** Merges parts (e.g. soldier body + held weapon) so a whole crowd is one instanced draw call. */
export function mergeParts(parts: BufferGeometry[]): BufferGeometry {
  const list = parts.map((g) => cleaned(g));
  const allIndexed = list.every((g) => g.index !== null);
  const uniform = allIndexed ? list : list.map((g) => (g.index ? g.toNonIndexed() : g));
  const merged = mergeGeometries(uniform, false);
  if (!merged) {
    throw new Error('geometry parts have incompatible attributes');
  }
  return merged;
}

/** Fetches each URL once even when several views ask for it. */
export class GeometryCache {
  private readonly loader = new GLTFLoader();
  private readonly pending = new Map<string, Promise<BufferGeometry>>();

  constructor(private readonly baseUrl: string) {}

  get(path: string): Promise<BufferGeometry> {
    let p = this.pending.get(path);
    if (!p) {
      p = loadGeometry(this.loader, this.baseUrl + path);
      this.pending.set(path, p);
    }
    return p.then((g) => g.clone());
  }
}
