// @ts-check
// 練習の設定（S02）：回・系・分野・対象・順番・問数を選んで始める。選んだものは fe:filter に覚えておく

import { h, byId } from './dom.js';
import * as nav from './nav.js';
import * as bank from '../bank.js';
import * as records from '../records.js';
import { startPractice } from './question.js';

const KEY = 'fe:filter';
/** @type {import('../bank.js').Filter} */
const DEFAULT = { exam: 'all', field: 'all', cat: 'all', target: 'all', order: 'order', limit: 0 };

/** @returns {import('../bank.js').Filter} */
function loadFilter() {
  try { return { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { return { ...DEFAULT }; }
}
/** @param {import('../bank.js').Filter} f */
function saveFilter(f) { try { localStorage.setItem(KEY, JSON.stringify(f)); } catch { /* 覚えられなくても動く */ } }

export function renderPractice() {
  const host = byId('screen-practice');
  if (!bank.hasBank()) {
    host.replaceChildren(h('div', { class: 'empty' },
      h('p', { class: 'empty-title' }, '問題集がまだ入っていないよ'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => nav.show('data') }, 'データの画面へ')));
    return;
  }
  const f = loadFilter();
  if (f.exam !== 'all' && !bank.exam(f.exam)) f.exam = 'all';
  /** @param {Partial<import('../bank.js').Filter>} patch */
  const set = (patch) => { saveFilter({ ...f, ...patch }); renderPractice(); };

  /**
   * @param {string} id @param {string} label
   * @param {{ value: string|number, label: string }[]} options @param {string|number} cur @param {(v: any) => void} onPick
   */
  const chips = (id, label, options, cur, onPick) => h('div', { class: 'field' },
    h('span', { class: 'label', id }, label),
    h('div', { class: 'chips', role: 'group', 'aria-labelledby': id },
      options.map((o) => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(o.value === cur), onclick: () => onPick(o.value) }, o.label))));

  const examSel = /** @type {HTMLSelectElement} */ (h('select', { class: 'select', id: 'f-exam', onchange: () => set({ exam: examSel.value }) },
    h('option', { value: 'all' }, 'すべての回'),
    bank.exams().map((e) => h('option', { value: e.id }, e.title))));
  examSel.value = f.exam;

  const ids = bank.select(f, records);
  const body = [
    h('h2', { class: 'h2' }, '範囲を選んで練習'),
    h('section', { class: 'panel' },
      h('div', { class: 'field' }, h('label', { for: 'f-exam' }, '回'), examSel),
      chips('f-field', '系', [{ value: 'all', label: 'すべて' }, ...Object.entries(bank.FIELDS).map(([k, x]) => ({ value: k, label: x.label }))], f.field, (v) => set({ field: v, cat: 'all' })),
      chips('f-cat', '分野', [{ value: 'all', label: 'すべて' }, ...Object.entries(bank.CATEGORIES)
        .filter(([k]) => f.field === 'all' || bank.FIELDS[f.field]?.cats.includes(k)).map(([k, l]) => ({ value: k, label: l }))], f.cat, (v) => set({ cat: v })),
      chips('f-target', '対象', [
        { value: 'all', label: 'すべて' }, { value: 'new', label: 'まだ解いていない' },
        { value: 'wrong', label: '前回まちがえた' }, { value: 'flag', label: '見直し印' }], f.target, (v) => set({ target: v })),
      chips('f-order', '順番', [{ value: 'order', label: '順番どおり' }, { value: 'shuffle', label: 'シャッフル' }], f.order, (v) => set({ order: v })),
      chips('f-limit', '問数', [{ value: 0, label: 'すべて' }, { value: 10, label: '10 問' }, { value: 20, label: '20 問' }, { value: 30, label: '30 問' }, { value: 60, label: '60 問' }], f.limit, (v) => set({ limit: v }))),
    h('p', { class: 'muted', role: 'status' }, ids.length ? `${ids.length} 問で練習するよ` : 'この範囲には問題がないよ'),
    h('button', {
      type: 'button', class: 'btn btn-primary btn-lg', disabled: !ids.length,
      onclick: () => startPractice(bank.select(f, records), { title: practiceTitle(f), from: 'practice' }),
    }, 'はじめる'),
  ];
  host.replaceChildren(...body);
}

/** @param {import('../bank.js').Filter} f */
function practiceTitle(f) {
  const parts = [];
  if (f.exam !== 'all') parts.push(bank.exam(f.exam)?.title ?? '');
  if (f.field !== 'all' && f.cat === 'all') parts.push(bank.FIELDS[f.field]?.label ?? '');
  if (f.cat !== 'all') parts.push(bank.CATEGORIES[f.cat] ?? '');
  if (f.target === 'wrong') parts.push('まちがえた問題');
  if (f.target === 'new') parts.push('まだの問題');
  if (f.target === 'flag') parts.push('見直し印');
  return parts.filter(Boolean).join('・') || '練習';
}
