// @ts-check
// 起動：保存を読む → 画面を出す → 同期を始める → Service Worker（オフライン用）を登録する

import { h, byId, icon } from './ui/dom.js';
import { toast } from './ui/toast.js';
import * as nav from './ui/nav.js';
import * as bank from './bank.js';
import * as records from './records.js';
import * as sync from './sync.js';
import * as db from './db.js';
import { DEFAULT_EXAM_DATE } from './version.js';
import { renderHome } from './ui/home.js';
import { renderPractice } from './ui/practice.js';
import { renderStats } from './ui/stats.js';
import { renderData } from './ui/data.js';

/** @type {Record<string, 'home'|'practice'|'stats'|'data'>} */
const NAV_ICONS = { home: 'home', practice: 'practice', stats: 'stats', data: 'data' };

function applySettings() {
  if (localStorage.getItem('fe:font') === 'large') document.documentElement.dataset.font = 'large';
  else delete document.documentElement.dataset.font;
  renderCountdown();
}

function renderCountdown() {
  const el = byId('countdown');
  const d = localStorage.getItem('fe:examDate') || DEFAULT_EXAM_DATE;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (!m) { el.hidden = true; return; }
  const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((target.getTime() - today.getTime()) / 86_400_000);
  if (days < 0) { el.hidden = true; return; }
  el.hidden = false;
  el.textContent = days === 0 ? '今日が試験！' : `試験まで あと${days}日`;
}

function renderSync() {
  const s = sync.status();
  const el = byId('sync-status');
  /** @type {Record<string, ['device'|'sync'|'check'|'offline'|'alert', string]>} */
  const map = {
    off: ['device', 'この端末だけ'], syncing: ['sync', '同期中'], synced: ['check', '同期済み'],
    paused: ['offline', 'オフライン'], error: ['alert', '同期エラー'],
  };
  const [ic, label] = map[s.state];
  el.dataset.state = s.state;
  el.replaceChildren(icon(ic, 16), h('span', {}, label));
  el.title = s.error || s.progress || label;
  el.setAttribute('aria-label', `同期の状態：${label}${s.error ? `（${s.error}）` : ''}。データの画面を開く`);
}

/** 入力の途中では描き直さない（ログインの欄が消えないように） */
function refreshSafely() {
  const a = document.activeElement;
  if (a && a.closest('#main') && a.matches('input, select, textarea')) return;
  nav.refresh();
}

function setupNav() {
  for (const b of document.querySelectorAll('.nav-btn')) {
    const btn = /** @type {HTMLButtonElement} */ (b);
    const tab = btn.dataset.tab ?? 'home';
    btn.prepend(icon(NAV_ICONS[tab] ?? 'home'));
    btn.addEventListener('click', () => nav.show(tab));
  }
  byId('sync-status').addEventListener('click', () => nav.show('data'));
  nav.register('home', renderHome);
  nav.register('practice', renderPractice);
  nav.register('stats', renderStats);
  nav.register('data', renderData);
}

function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  if (local && !new URLSearchParams(location.search).has('sw')) return; // 手元で作っている間は使わない
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    /** @param {ServiceWorker} w */
    const offer = (w) => {
      byId('update-banner').hidden = false;
      byId('update-button').onclick = () => w.postMessage('skipWaiting');
    };
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) offer(w); });
    });
    // 開きっぱなしでも、画面に戻ったときに新しい版を確かめる
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
  }).catch(() => { /* 登録できなくても、ふつうに動く */ });
}

async function start() {
  applySettings();
  setupNav();
  window.addEventListener('fe:settings', applySettings);
  try {
    await Promise.all([bank.load(), records.load()]);
  } catch (e) {
    toast(`端末のデータを読めませんでした：${e instanceof Error ? e.message : String(e)}`, { tone: 'danger', ms: 8000 });
  }
  nav.show('home', { focus: false });
  bank.subscribe(refreshSafely);
  records.subscribe(refreshSafely);
  sync.subscribe(() => { renderSync(); refreshSafely(); });
  renderSync();
  sync.init();
  if (bank.hasBank()) db.askPersist();
  setupServiceWorker();
  // 日付が変わったら「あと n 日」を直す
  window.setInterval(renderCountdown, 60_000);
}

start();
