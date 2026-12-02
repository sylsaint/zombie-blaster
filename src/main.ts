import './style.css';
import { Game } from './core/game';
import { getLevel } from './core/levels';
import { startingLook } from './core/weapons';
import { exposeDebug } from './debug';
import { GameRenderer } from './render/game-renderer';
import { createRenderer } from './render/renderer';
import { installAudioUnlock } from './ui/audio-unlock';
import { DragInput } from './ui/drag-input';
import { Overlay } from './ui/overlay';

function requireElement<T extends HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) {
    throw new Error(`missing ${selector}`);
  }
  return el;
}

const app = requireElement<HTMLElement>('#app');
const canvas = requireElement<HTMLCanvasElement>('#scene');

const level = getLevel(1);
const game = new Game(level);

const overlay = new Overlay(app, {
  onStart: () => game.start(),
  onBack: () => game.backToMenu(),
});
overlay.setLevelTitle(level.title);
overlay.setSquadCount(game.squadCount);
overlay.showScreen(game.screen);

game.on((event) => {
  if (event.type === 'screen') {
    overlay.showScreen(event.to);
  } else {
    overlay.setSquadCount(event.count);
  }
});

let dragDistance = 0;
new DragInput(app, {
  enabled: () => game.screen === 'playing',
  onDrag: (dx, width) => {
    game.drag(dx, width);
    dragDistance += Math.abs(dx);
    if (dragDistance > 24) {
      overlay.dismissDragHint();
    }
  },
});
game.on((event) => {
  if (event.type === 'screen') {
    dragDistance = 0;
  }
});

installAudioUnlock();
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());

const created = createRenderer(canvas);
let view: GameRenderer | null = null;
let contextLost = false;

if (created.ok) {
  view = new GameRenderer(created.renderer);
  const resize = (): void => {
    const rect = app.getBoundingClientRect();
    view?.resize(rect.width, rect.height, window.devicePixelRatio);
  };
  new ResizeObserver(resize).observe(app);
  resize();

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    contextLost = true;
  });
  canvas.addEventListener('webglcontextrestored', () => {
    contextLost = false;
  });

  void view.loadSquadModel(startingLook(), import.meta.env.BASE_URL);
} else {
  console.warn(`[zombie-blaster] WebGL unavailable (${created.reason}); UI only.`);
  canvas.hidden = true;
  overlay.showWebGLFallback();
}

exposeDebug(() => ({
  screen: game.screen,
  level: level.levelIndex,
  squadX: game.squadX,
  squadCount: game.squadCount,
  rendererReady: view !== null && !contextLost,
  glbLoaded: view?.glbLoaded ?? false,
}));

let last = performance.now();
let lastX = game.squadX;
const tick = (now: number): void => {
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  game.update(dt);
  const lateralVelocity = dt > 0 ? (game.squadX - lastX) / dt : 0;
  lastX = game.squadX;
  if (view && !contextLost) {
    view.frame({
      screen: game.screen,
      squadX: game.squadX,
      squadCount: game.squadCount,
      distance: game.distance,
      time: now / 1000,
      dt,
      lateralVelocity,
    });
  }
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
