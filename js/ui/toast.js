// @ts-check
// 画面の上に短く出すお知らせ

import { byId } from './dom.js';

/** @type {number|undefined} */
let timer;

/**
 * @param {string} text
 * @param {{ tone?: 'danger', ms?: number, action?: { label: string, run: () => void } }} [opts]
 */
export function toast(text, opts = {}) {
  const el = byId('toast');
  const btn = /** @type {HTMLButtonElement} */ (byId('toast-action'));
  byId('toast-text').textContent = text;
  if (opts.tone) el.dataset.tone = opts.tone; else delete el.dataset.tone;
  if (opts.action) {
    const { run, label } = opts.action;
    btn.textContent = label;
    btn.hidden = false;
    btn.onclick = () => { hide(); run(); };
  } else {
    btn.hidden = true;
    btn.onclick = null;
  }
  el.hidden = false;
  window.clearTimeout(timer);
  timer = window.setTimeout(hide, opts.ms ?? 3500);
}

function hide() {
  byId('toast').hidden = true;
}
