import { stars } from './core/game';
import type { LevelDef } from './core/types';
import { setSound, sfx, unlockAudio } from './game/audio';
import { setSymbols, thumbnail } from './game/draw';
import { LEVELS } from './game/levels';
import { setHaptics } from './game/platform';
import { PlayView } from './game/play';
import { isOpen, loadSave, writeSave } from './game/save';

const params = new URLSearchParams(location.search);
const ALL = params.has('all') || location.hash === '#all';
const SPEED = Number(params.get('speed') || 1);

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const ui = document.getElementById('ui')!;
const save = loadSave();
setSound(save.sound);
setHaptics(save.haptics);
setSymbols(save.symbols);

const ICON = {
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="#3b2416" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  retry: '<svg viewBox="0 0 24 24" fill="none" stroke="#3b2416" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/></svg>',
  hint: '<svg viewBox="0 0 24 24" fill="none" stroke="#3b2416" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" fill="#ffe08a"/></svg>',
  fast: '<svg viewBox="0 0 24 24" fill="#3b2416"><path d="M3 6l8 6-8 6zM12 6l8 6-8 6z"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="#3b2416" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg>',
};

const h = (html: string) => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
};
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const starStr = (n: number, total = 3) => '<i>★</i>'.repeat(n) + '★'.repeat(total - n);

let view: PlayView;
let current = -1; // level index, -1 on menus
let hintsUsed = 0;
let fast = false;
let tipEl: HTMLElement | null = null;
let worker: Worker | null = null;

// ---------- the loop

let last = performance.now();
function frame(t: number) {
  const dt = (t - last) / 1000;
  last = t;
  view.update(dt);
  view.render();
  requestAnimationFrame(frame);
}

window.addEventListener('resize', () => {
  view.resize();
  if (tipEl) placeTip(tipEl);
});
canvas.addEventListener('pointerdown', (e) => {
  unlockAudio();
  if (current < 0) return;
  view.tap(e.clientX, e.clientY);
});
// iOS only lets audio start inside certain gestures; try them all
for (const ev of ['pointerdown', 'touchend', 'click'] as const) document.addEventListener(ev, unlockAudio, { capture: true });

// ---------- screens

function clearUI() {
  ui.innerHTML = '';
  tipEl = null;
}

function demoView() {
  const lv = LEVELS[LEVELS.length - 1];
  view?.dispose();
  const v = new PlayView(canvas, lv);
  v.demo = true;
  v.speed = 1.8;
  v.resize();
  return v;
}

function showTitle() {
  current = -1;
  if (!view?.demo) view = demoView();
  clearUI();
  const next = LEVELS.findIndex((l) => !save.stars[l.id]);
  const el = h(`
    <div class="screen" style="background:linear-gradient(rgba(40,24,12,0) 62%,rgba(40,24,12,0.6))">
      <div class="logo">Marching<br>Orders<small>an ant picnic puzzle</small></div>
      <div class="menu">
        <button class="btn go" data-a="play">${next > 0 ? `Play level ${next + 1}` : next === 0 ? 'Play' : 'Play again'}</button>
        <button class="btn" data-a="album">Picnic album</button>
        <button class="btn small" data-a="settings">Settings</button>
      </div>
    </div>`);
  el.querySelector('[data-a=play]')!.addEventListener('click', () => {
    sfx.button();
    startLevel(Math.max(0, next));
  });
  el.querySelector('[data-a=album]')!.addEventListener('click', () => {
    sfx.button();
    showAlbum();
  });
  el.querySelector('[data-a=settings]')!.addEventListener('click', () => {
    sfx.button();
    showSettings();
  });
  ui.append(el);
}

function showAlbum() {
  current = -1;
  if (!view?.demo) view = demoView();
  clearUI();
  const total = LEVELS.reduce((a, l) => a + (save.stars[l.id] ?? 0), 0);
  const el = h(`
    <div class="screen" style="background:rgba(40,24,12,0.82)">
      <div class="album">
        <div class="row" style="justify-content:flex-start"><button class="chip" data-a="back" aria-label="Back">${ICON.back}</button></div>
        <h1>Picnic album</h1>
        <p class="sub">${total} of ${LEVELS.length * 3} stars</p>
        <div class="grid"></div>
      </div>
    </div>`);
  const grid = el.querySelector('.grid')!;
  const ids = LEVELS.map((l) => l.id);
  LEVELS.forEach((lv, i) => {
    const open = isOpen(save, ids, i, ALL);
    const s = save.stars[lv.id] ?? 0;
    const card = h(`<button class="card${open ? '' : ' locked'}" ${open ? '' : 'aria-disabled="true"'}>
      <canvas></canvas><span class="no">${i + 1}</span>
      <span class="nm">${open ? esc(lv.name) : 'Locked'}</span>
      <span class="st">${starStr(s)}</span></button>`);
    thumbnail(card.querySelector('canvas')!, lv.art, 150);
    card.addEventListener('click', () => {
      if (!open) {
        sfx.nope();
        return;
      }
      sfx.button();
      startLevel(i);
    });
    grid.append(card);
  });
  el.querySelector('[data-a=back]')!.addEventListener('click', () => {
    sfx.button();
    showTitle();
  });
  ui.append(el);
}

function showSettings() {
  const veil = h(`<div class="veil"><div class="dlg">
    <h2>Settings</h2>
    <div class="toggle">Sound <button aria-pressed="${save.sound}" data-k="sound" aria-label="Sound"></button></div>
    <div class="toggle">Vibration <button aria-pressed="${save.haptics}" data-k="haptics" aria-label="Vibration"></button></div>
    <div class="toggle">Colour symbols <button aria-pressed="${save.symbols}" data-k="symbols" aria-label="Colour symbols"></button></div>
    <p style="font-size:13px;opacity:.7;margin:10px 0 14px">Install it: in Safari tap Share, then Add to Home Screen.</p>
    <div class="col"><button class="btn small go" data-a="ok">Done</button></div>
  </div></div>`);
  veil.querySelectorAll<HTMLButtonElement>('[data-k]').forEach((b) =>
    b.addEventListener('click', () => {
      const k = b.dataset.k as 'sound' | 'haptics' | 'symbols';
      save[k] = !save[k];
      b.setAttribute('aria-pressed', String(save[k]));
      setSound(save.sound);
      setHaptics(save.haptics);
      setSymbols(save.symbols);
      writeSave(save);
      sfx.button();
    }),
  );
  veil.querySelector('[data-a=ok]')!.addEventListener('click', () => veil.remove());
  ui.append(veil);
}

function startLevel(i: number) {
  current = i;
  hintsUsed = 0;
  const lv = LEVELS[i];
  view?.dispose();
  view = new PlayView(canvas, lv, {
    onTap: () => {
      tipEl?.classList.add('gone');
      refreshBar();
    },
    onWin: () => showWin(),
    onJam: () => showJam(),
    onStuck: () => showStuck(),
  });
  view.speed = SPEED * (fast ? 2.2 : 1);
  clearUI();
  const bar = h(`<div class="bar">
    <button class="chip" data-a="back" aria-label="Back to album">${ICON.back}</button>
    <div class="title"><b>${i + 1}. ${esc(lv.name)}</b><span data-k="taps"></span></div>
    <button class="chip" data-a="fast" aria-label="Fast ants" aria-pressed="${fast}">${ICON.fast}</button>
    <button class="chip" data-a="hint" aria-label="Hint">${ICON.hint}</button>
    <button class="chip" data-a="retry" aria-label="Start again">${ICON.retry}</button>
  </div>`);
  bar.querySelector('[data-a=back]')!.addEventListener('click', () => {
    sfx.button();
    showAlbum();
  });
  bar.querySelector('[data-a=retry]')!.addEventListener('click', () => {
    sfx.button();
    startLevel(i);
  });
  bar.querySelector('[data-a=hint]')!.addEventListener('click', () => askHint());
  const fastBtn = bar.querySelector<HTMLButtonElement>('[data-a=fast]')!;
  fastBtn.addEventListener('click', () => {
    fast = !fast;
    fastBtn.setAttribute('aria-pressed', String(fast));
    view.speed = SPEED * (fast ? 2.2 : 1);
    sfx.button();
  });
  ui.append(bar);
  if (lv.tip) {
    tipEl = h(`<div class="tip">${esc(lv.tip)}</div>`);
    placeTip(tipEl);
    ui.append(tipEl);
    if (i === 0) view.hint = { kind: 't', i: 0 };
  }
  refreshBar();
}

function refreshBar() {
  const el = ui.querySelector('[data-k=taps]');
  if (!el || current < 0) return;
  const lv = LEVELS[current];
  el.textContent = `Taps ${view.game.taps} · Par ${lv.par}`;
}

function askHint() {
  if (current < 0 || view.game.status !== 'play') return;
  if (view.game.busy) {
    sfx.nope();
    flashTip('Wait for the ants to finish their lap.');
    return;
  }
  const g = view.game;
  const lv = LEVELS[current];
  const heads = lv.columns.map((c, i) => c.length - g.tunnels[i].length);
  const rest = g.slots.filter((r) => r).map((r) => [r!.c, r!.n] as [number, number]);
  worker?.terminate();
  worker = new Worker(new URL('./game/hint.worker.ts', import.meta.url), { type: 'module' });
  const asked = view;
  worker.onmessage = (e: MessageEvent<string | null>) => {
    worker?.terminate();
    worker = null;
    if (view !== asked || view.game.busy) return;
    const mv = e.data;
    if (mv === 'limit') {
      flashTip('Too tangled to see a way from here. Try starting again.');
      sfx.nope();
      return;
    }
    if (!mv) {
      flashTip('No way out from here. Start again, or dig a spare chamber.');
      sfx.nope();
      return;
    }
    hintsUsed++;
    sfx.hint();
    if (mv[0] === 't') view.hint = { kind: 't', i: Number(mv.slice(1)) };
    else {
      const [c, n] = mv.slice(1).split(':').map(Number);
      const k = g.slots.findIndex((r) => r && r.c === c && r.n === n);
      view.hint = { kind: 'r', i: k };
    }
    flashTip('Hints cost a star.');
  };
  worker.postMessage({ level: lv, slots: g.slots.length, from: { cells: g.cells, heads, rest } });
}

function flashTip(text: string) {
  tipEl?.remove();
  tipEl = h(`<div class="tip">${esc(text)}</div>`);
  placeTip(tipEl);
  ui.append(tipEl);
  const el = tipEl;
  setTimeout(() => el.classList.add('gone'), 2200);
}

/** Just above the trail, which leaves room for it on levels with a tip. */
function placeTip(el: HTMLElement) {
  el.style.top = `${Math.max(view.L.oy - view.L.cs * 1.1 - 8, 0)}px`;
  el.style.transform = 'translateX(-50%) translateY(-100%)';
}

function dialog(html: string, actions: Record<string, () => void>) {
  const veil = h(`<div class="veil"><div class="dlg">${html}</div></div>`);
  for (const [k, fn] of Object.entries(actions))
    veil.querySelector(`[data-a=${k}]`)?.addEventListener('click', () => {
      sfx.button();
      veil.remove();
      fn();
    });
  ui.append(veil);
  return veil;
}

function showWin() {
  const i = current;
  const lv = LEVELS[i];
  const g = view.game;
  const s = stars(g.taps, lv.par, g.rescues + hintsUsed);
  const prev = save.stars[lv.id] ?? 0;
  save.stars[lv.id] = Math.max(prev, s);
  save.best[lv.id] = Math.min(save.best[lv.id] ?? Infinity, g.taps);
  writeSave(save);
  const last = i === LEVELS.length - 1;
  const why =
    g.rescues + hintsUsed > 0
      ? `${[g.rescues ? `${g.rescues} spare chamber${g.rescues > 1 ? 's' : ''}` : '', hintsUsed ? `${hintsUsed} hint${hintsUsed > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ')} used`
      : g.taps <= lv.par
        ? 'Perfect marching orders!'
        : `Par is ${lv.par} taps`;
  const el = dialog(
    `<h2>${last ? 'Feast complete!' : 'Picnic raided!'}</h2>
     <canvas class="pic"></canvas>
     <div class="stars">${[0, 1, 2].map((k) => (k < s ? `<i style="animation-delay:${0.2 + k * 0.18}s">★</i>` : '★')).join('')}</div>
     <div class="meta">${g.taps} taps · ${esc(why)}</div>
     <div class="col">
       ${last ? '' : '<button class="btn go" data-a="next">Next picnic</button>'}
       <div class="row"><button class="btn small" data-a="again">Replay</button><button class="btn small" data-a="album">Album</button></div>
     </div>`,
    { next: () => startLevel(i + 1), again: () => startLevel(i), album: () => showAlbum() },
  );
  thumbnail(el.querySelector('canvas')!, lv.art, 132);
  for (let k = 0; k < s; k++) setTimeout(() => sfx.star(k), 250 + k * 180);
}

function showJam() {
  const i = current;
  dialog(
    `<h2>Traffic jam!</h2>
     <p>A hungry squad came home and every chamber was full.</p>
     <div class="col">
       <button class="btn go" data-a="again">Try again</button>
       <button class="btn small" data-a="dig">Dig a spare chamber (−1★)</button>
     </div>`,
    { again: () => startLevel(i), dig: () => view.rescue() },
  );
}

function showStuck() {
  const i = current;
  if (view.game.status !== 'play') return;
  dialog(
    `<h2>Dead end?</h2>
     <p>Every chamber is full, and no squad can reach its crumbs on its own.</p>
     <div class="col">
       <button class="btn go" data-a="again">Try again</button>
       <button class="btn small" data-a="dig">Dig a spare chamber (−1★)</button>
       <button class="btn small" data-a="keep">Keep looking</button>
     </div>`,
    { again: () => startLevel(i), dig: () => view.rescue(), keep: () => {} },
  );
}

// ---------- boot

const start = Number(params.get('level') || 0);
view = demoView();
if (start >= 1 && start <= LEVELS.length) startLevel(start - 1);
else showTitle();
requestAnimationFrame((t) => {
  last = t;
  frame(t);
});

const framed = (() => {
  try {
    return window.top !== window;
  } catch {
    return true;
  }
})();
if (import.meta.env.PROD && 'serviceWorker' in navigator && !framed && !params.has('nosw')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}

// test hook (the Playwright runner uses it)
(window as unknown as { __mo: unknown }).__mo = {
  get view() {
    return view;
  },
  levels: LEVELS as LevelDef[],
  startLevel,
};
