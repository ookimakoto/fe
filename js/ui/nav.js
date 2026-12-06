// @ts-check
// 画面の切り替え（下のメニューの 4 つと、問題を解く画面）

import { byId } from './dom.js';

/** @typedef {'home'|'practice'|'stats'|'data'|'run'} ScreenName */
const SCREENS = /** @type {ScreenName[]} */ (['home', 'practice', 'stats', 'data', 'run']);
/** @type {ScreenName} */
let cur = 'home';
/** @type {Partial<Record<ScreenName, () => void>>} */
const renderers = {};

/** @param {ScreenName} name @param {() => void} fn */
export function register(name, fn) { renderers[name] = fn; }

export function current() { return cur; }

/** @param {string} name @param {{ focus?: boolean }} [opts] */
export function show(name, opts = {}) {
  const next = /** @type {ScreenName} */ (SCREENS.includes(/** @type {ScreenName} */ (name)) ? name : 'home');
  for (const s of SCREENS) byId(`screen-${s}`).hidden = s !== next;
  document.body.classList.toggle('running', next === 'run');
  for (const b of document.querySelectorAll('.nav-btn')) {
    if (/** @type {HTMLElement} */ (b).dataset.tab === next) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  cur = next;
  if (next !== 'run') renderers[next]?.();
  window.scrollTo(0, 0);
  if (opts.focus !== false) byId('main').focus({ preventScroll: true });
}

/** 今の画面を描き直す（問題を解いている間はしない） */
export function refresh() {
  if (cur !== 'run') renderers[cur]?.();
}
