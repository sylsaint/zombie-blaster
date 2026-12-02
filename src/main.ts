import './style.css';
import { AudioEngine, comboRate } from './audio/audio-engine';
import type { SfxId } from './audio/sfx-manifest';
import { Game, MAX_STEP } from './core/game';
import { getLevel, levelCount } from './core/levels';
import type { RunEvent } from './core/sim';
import { getSkill } from './core/skills';
import type { WeaponId } from './core/weapons';
import { exposeDebug } from './debug';
import { GameRenderer } from './render/game-renderer';
import { createRenderer } from './render/renderer';
import { SaveStore } from './storage/save-store';
import { DragInput } from './ui/drag-input';
import { Overlay, type FloatKind } from './ui/overlay';

function requireElement<T extends HTMLElement>(selector: string): T {
  const el = document.querySelector<T>(selector);
  if (!el) {
    throw new Error(`missing ${selector}`);
  }
  return el;
}

const BASE = import.meta.env.BASE_URL;
const app = requireElement<HTMLElement>('#app');
const canvas = requireElement<HTMLCanvasElement>('#scene');

/** `?speed=N` (1–8) runs the game clock faster; a debugging and automation aid only. */
const SPEED = (() => {
  const raw = Number(new URLSearchParams(window.location.search).get('speed'));
  return Number.isFinite(raw) && raw >= 1 ? Math.min(raw, 8) : 1;
})();

const level = getLevel(1);
const store = new SaveStore();
const game = new Game(level, {
  save: store.load().data,
  seed: Math.floor(Math.random() * 2 ** 31),
  levelCount: levelCount(),
});

const audio = new AudioEngine(BASE);
audio.setMuted(game.save.settings.muted);
audio.install(window, document);

const FIRE_CUE: Record<WeaponId, SfxId> = {
  pistol: 'pistol',
  rifle: 'rifle',
  shotgun: 'shotgun',
  gatling: 'gatling',
  rocket: 'rocket',
};

const overlay = new Overlay(app, {
  onStart: () => {
    audio.unlock();
    audio.play('tap');
    game.start();
  },
  onBack: () => {
    audio.play('tap');
    game.backToMenu();
  },
  onRetry: () => {
    audio.play('tap');
    game.retry();
  },
  onMenu: () => {
    audio.play('tap');
    game.backToMenu();
  },
  onPick: (index) => game.pickUpgrade(index),
  onAttack: () => {
    if (game.buyAttack()) {
      audio.play('coin');
    }
  },
  onMute: () => game.setMuted(!game.save.settings.muted),
});
overlay.setLevelTitle(level.title);
overlay.setSquadCount(game.squadCount);
overlay.setSave(game.save, level.levelIndex);
overlay.setWeapon(game.run.weapon.name);
overlay.showScreen(game.screen);

let view: GameRenderer | null = null;
let contextLost = false;
let dragDistance = 0;

function squadPoint(): { x: number; y: number } {
  if (view) {
    return view.projectSquad(game.run, 2.3);
  }
  const rect = app.getBoundingClientRect();
  return { x: rect.width / 2, y: rect.height * 0.72 };
}

function float(text: string, kind: FloatKind, dy = 0): void {
  const p = squadPoint();
  overlay.floatText(text, kind, p.x, p.y - 30 + dy);
}

function onRunEvent(e: RunEvent): void {
  switch (e.type) {
    case 'fire':
      audio.play(FIRE_CUE[e.weapon]);
      view?.recoil();
      break;
    case 'hit':
      audio.play(e.kind === 'grunt' ? 'hit' : 'hitMetal');
      break;
    case 'kill':
      if (!e.byContact) {
        audio.play('die', { rate: comboRate(e.combo) });
      }
      if (e.kind !== 'grunt') {
        audio.play('explosionL');
        view?.addTrauma(0.5);
      }
      break;
    case 'combo':
      audio.play('combo');
      float(`${e.count} 连杀`, 'info', -40);
      break;
    case 'explosion':
      audio.play('explosionS');
      view?.addTrauma(0.25);
      break;
    case 'gate':
      audio.play(e.outcome.buff ? 'gateGood' : 'gateBad');
      float(e.outcome.text, e.outcome.buff ? 'good' : 'bad');
      view?.pulseSquad();
      break;
    case 'weapon':
      audio.play('weaponUp');
      overlay.setWeapon(e.weapon.name);
      break;
    case 'squadLoss':
      audio.play('squadLoss');
      if (e.cause !== 'gate') {
        float(`-${e.amount}`, 'bad', 24);
      }
      overlay.flashDamage();
      view?.addTrauma(0.3);
      break;
    case 'eliteSpawn':
      audio.play('groan');
      break;
    case 'finale':
      float('精英来袭！', 'info', -60);
      break;
    case 'slamWarn':
      audio.play('warning');
      break;
    case 'slam':
      audio.play('eliteSlam');
      view?.addTrauma(e.hit ? 0.45 : 0.2);
      break;
    case 'gateMissed':
    case 'levelUp':
    case 'end':
      break;
  }
}

game.on((event) => {
  switch (event.type) {
    case 'screen':
      overlay.showScreen(event.to);
      if (event.to === 'playing' && event.from !== 'upgrade') {
        overlay.setWeapon(game.run.weapon.name);
        overlay.setProgress(0);
        dragDistance = 0;
      }
      break;
    case 'squad':
      overlay.setSquadCount(event.count);
      break;
    case 'run':
      onRunEvent(event.event);
      break;
    case 'offer':
      overlay.showOffer(event.cards.map((id) => ({ spec: getSkill(id), level: game.run.skills[id] })));
      audio.play('levelUp');
      break;
    case 'picked':
      audio.play('cardPick');
      break;
    case 'result':
      overlay.showResult(event.result);
      audio.play(event.result.summary.outcome === 'win' ? 'win' : 'lose');
      if (event.result.reward.coins > 0) {
        audio.play('coinTally');
      }
      break;
    case 'save':
      store.save(event.save);
      overlay.setSave(event.save, level.levelIndex);
      audio.setMuted(event.save.settings.muted);
      break;
  }
});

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

document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());

let last = performance.now();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    game.pause();
  } else {
    game.resume();
    last = performance.now();
  }
});

const created = createRenderer(canvas);
if (created.ok) {
  const renderer = new GameRenderer(created.renderer);
  view = renderer;
  const resize = (): void => {
    const rect = app.getBoundingClientRect();
    renderer.resize(rect.width, rect.height, window.devicePixelRatio);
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

  void renderer.load(BASE);
  void document.fonts
    .load('64px "ZB Display"', '高速+10武器')
    .catch(() => [])
    .then(() => renderer.fontsReady());
} else {
  console.warn(`[zombie-blaster] WebGL unavailable (${created.reason}); UI only.`);
  canvas.hidden = true;
  overlay.showWebGLFallback();
}

exposeDebug(() => {
  const run = game.run;
  return {
    screen: game.screen,
    level: level.levelIndex,
    distance: run.distance,
    squadX: run.squadX,
    squadCount: run.count,
    weaponId: run.weapon.id,
    wornWeaponTier: view?.wornWeaponTier ?? run.weaponTier,
    enemiesAlive: run.enemiesAlive,
    kills: run.kills,
    gatesPassed: run.gatesPassed,
    upgradesOffered: game.upgradesOffered,
    offer: game.offer ?? [],
    result: game.outcome,
    stars: game.result?.reward.stars ?? 0,
    coins: game.save.coins,
    paused: game.paused,
    audioUnlocked: audio.unlocked,
    audioState: audio.state,
    sfxLoaded: audio.loaded,
    muted: audio.muted,
    drawCalls: view?.drawCalls ?? 0,
    rendererReady: view !== null && !contextLost,
    glbLoaded: view?.glbLoaded ?? false,
  };
});

let lastX = game.squadX;
const tick = (now: number): void => {
  const real = Math.min(Math.max((now - last) / 1000, 0), 0.25);
  last = now;
  let remaining = real * SPEED;
  while (remaining > 1e-6) {
    const step = Math.min(remaining, MAX_STEP);
    game.update(step);
    remaining -= step;
  }
  const dt = real;
  const lateralVelocity = dt > 0 ? (game.squadX - lastX) / dt : 0;
  lastX = game.squadX;
  const run = game.run;
  const inRun = game.screen === 'playing' || game.screen === 'upgrade';
  if (inRun) {
    overlay.setProgress(run.progress);
    const elite = run.enemies.find((e) => e.finale && e.spec.kind !== 'grunt');
    overlay.setElite(elite && run.inFinale ? elite.hp / elite.maxHp : null, elite?.spec.name);
  }
  if (view && !contextLost) {
    view.frame({ screen: game.screen, run, time: now / 1000, dt, lateralVelocity });
  }
  if (inRun) {
    const p = squadPoint();
    overlay.setSquadTag(p.x, p.y);
  }
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
