import { NoToneMapping, SRGBColorSpace, WebGLRenderer } from 'three';
import WebGL from 'three/addons/capabilities/WebGL.js';

export const MAX_PIXEL_RATIO = 2;

export function cappedPixelRatio(devicePixelRatio: number): number {
  const ratio = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(ratio, MAX_PIXEL_RATIO);
}

export type RendererResult = { ok: true; renderer: WebGLRenderer } | { ok: false; reason: string };

/**
 * Creates the one WebGL2 renderer the game uses. Never throws: a missing or blocked
 * WebGL context comes back as `{ ok: false }` so the UI can show a fallback message.
 */
export function createRenderer(canvas: HTMLCanvasElement): RendererResult {
  if (!WebGL.isWebGL2Available()) {
    return { ok: false, reason: 'webgl2-unavailable' };
  }
  try {
    const renderer = new WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    renderer.setPixelRatio(cappedPixelRatio(window.devicePixelRatio));
    renderer.outputColorSpace = SRGBColorSpace;
    renderer.toneMapping = NoToneMapping;
    renderer.shadowMap.enabled = false;
    return { ok: true, renderer };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
