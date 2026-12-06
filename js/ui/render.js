// @ts-check
// 問題の文を画面の形にする。文字はすべて textContent で入れ（HTML として解釈しない）、
// ［ａ］（空欄）と <u>…</u>（下線部）の 2 つだけを形にする。図はタップで大きく見られる。

import { h, icon } from './dom.js';
import * as bank from '../bank.js';

const TOKEN = /(［[^］\n]{0,6}］|<u>[\s\S]*?<\/u>)/;

/** 1 行の文を、空欄・下線部つきの部品にする @param {string} text @returns {(Node|string)[]} */
export function inline(text) {
  /** @type {(Node|string)[]} */
  const out = [];
  for (const part of String(text ?? '').split(TOKEN)) {
    if (!part) continue;
    if (part.startsWith('［') && part.endsWith('］')) {
      const k = part.slice(1, -1).trim();
      out.push(h('span', { class: 'blank', 'aria-label': k ? `空欄${k}` : '空欄' }, k || '　'));
    } else if (part.startsWith('<u>') && part.endsWith('</u>')) {
      out.push(h('u', {}, ...inline(part.slice(3, -4))));
    } else {
      // 改行は <br> に
      part.split('\n').forEach((line, i) => { if (i) out.push(h('br')); if (line) out.push(line); });
    }
  }
  return out;
}

/** 表（1 行目が見出し。1 行目だけ 1 つ少ないときは左上を空ける） @param {string[][]} rows */
export function table(rows) {
  const max = Math.max(...rows.map((r) => r.length));
  const fixed = rows.map((r, i) => (i === 0 && r.length === max - 1 && rows.length > 1 ? ['', ...r] : r));
  // 長い文（16 字より長い）のマスは左寄せにする（折り返したときに読みやすい）
  const cell = (/** @type {string} */ c) => h('td', String(c).length > 16 ? { class: 'is-long' } : {}, ...inline(c));
  return h('div', { class: 'tbl-wrap' },
    h('table', { class: 'tbl' }, h('tbody', {}, fixed.map((r) => h('tr', {}, r.map(cell))))));
}

/** @param {import('../bank.js').Block[]} list @returns {Node[]} */
export function blocks(list) {
  return (list ?? []).map((b) => {
    if (b.type === 'p') return h('p', {}, ...inline(b.text));
    if (b.type === 'table') return table(b.rows);
    if (b.type === 'pre') return h('pre', { class: 'q-pre' }, b.text);
    return figure(b.id);
  });
}

/** 図（タップで拡大） @param {string} id @param {string} [label] */
export function figure(id, label = '図') {
  // 幅と高さを先に書いておくと、絵を読み込む前から同じ縦横の比の場所が空く（読み込んだときに、下の文や選択肢がずれない）。
  // 図は 200dpi で切り出してあるので、半分の大きさ（図の中の字がおよそ 15px）で出す。画面より広い図は画面の幅に縮める
  const size = bank.figureSize(id);
  const w = size ? Math.round(size[0] / 2) : undefined;
  const ht = size ? Math.round(size[1] / 2) : undefined;
  const img = /** @type {HTMLImageElement} */ (h('img', { class: 'fig', alt: label, decoding: 'async', width: w, height: ht }));
  const btn = h('button', { type: 'button', class: 'fig-btn', 'aria-label': `${label}を大きく見る`, onclick: () => zoom(id, label) },
    img, h('small', { class: 'row' }, icon('zoom', 14), 'タップで拡大'));
  bank.figureUrl(id).then((url) => {
    if (url) img.src = url;
    else btn.replaceWith(h('p', { class: 'notice', text: `${label}が見つかりません。データの画面で問題集を取り込み直してください` }));
  });
  return btn;
}

/**
 * ボタンの中に置く図（選択肢が 1 つずつ図のとき）。押すと選択肢を選ぶので、拡大のボタンにはしない
 * @param {string} id @param {string} label
 */
export function figImage(id, label) {
  const size = bank.figureSize(id);
  const img = /** @type {HTMLImageElement} */ (h('img', {
    class: 'choice-fig', alt: label, decoding: 'async',
    width: size ? Math.round(size[0] / 2) : undefined, height: size ? Math.round(size[1] / 2) : undefined,
  }));
  bank.figureUrl(id).then((url) => { if (url) img.src = url; });
  return img;
}

/** 図を画面いっぱいに出す @param {string} id @param {string} [label] */
export async function zoom(id, label = '図') {
  const url = await bank.figureUrl(id);
  if (!url) return;
  const opener = /** @type {HTMLElement|null} */ (document.activeElement);
  /** @param {KeyboardEvent} e */
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
  const close = () => { el.remove(); document.removeEventListener('keydown', onKey, true); opener?.focus?.(); };
  const closeBtn = h('button', { type: 'button', class: 'btn btn-sm', onclick: close }, icon('close', 18), '閉じる');
  const el = h('div', { class: 'zoom', role: 'dialog', 'aria-modal': 'true', 'aria-label': `${label}（拡大）` },
    h('div', { class: 'zoom-bar' }, closeBtn),
    h('div', { class: 'zoom-body' }, h('img', { src: url, alt: `${label}（拡大）` })));
  document.body.append(el);
  document.addEventListener('keydown', onKey, true);
  closeBtn.focus();
}

/**
 * 割合の横棒（系ごと・分野ごと・回ごと）
 * @param {string} label @param {number} ok @param {number} n @param {string} text
 */
export function barRow(label, ok, n, text) {
  const pct = n ? Math.round((ok / n) * 100) : 0;
  return h('div', { class: 'bar-row' },
    h('span', { title: label }, label),
    h('div', { class: 'rail', role: 'img', 'aria-label': n ? `正答率 ${pct}%` : 'まだ解いていない' },
      h('div', { class: `fill${n === 0 ? ' is-none' : pct < 60 ? ' is-low' : ''}`, style: `width:${pct}%` })),
    h('b', {}, text));
}

/** 図の拡大やダイアログが開いているか（キー操作を止める） */
export function overlayOpen() {
  return !!document.querySelector('.zoom, dialog[open]');
}
