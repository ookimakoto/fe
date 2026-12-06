// @ts-check
// ホーム（S01）：続きから・今日の数・すぐ練習・回のカード

import { h, byId, mmss } from './dom.js';
import { openDialog } from './dialog.js';
import * as nav from './nav.js';
import * as bank from '../bank.js';
import * as records from '../records.js';
import * as sync from '../sync.js';
import { isPass } from '../score.js';
import { activeExam, discardActive, resumeExam, startExam, startPractice, showResult } from './question.js';

export function renderHome() {
  const host = byId('screen-home');
  if (!bank.hasBank()) { host.replaceChildren(emptyHome()); return; }
  /** @type {Node[]} */
  const parts = [];
  const a = activeExam();
  if (a) {
    const p = resumePanel(a);
    if (p) parts.push(p);
  }
  parts.push(todayPanel(), quickPanel());
  parts.push(h('h2', { class: 'h2' }, '過去問（新しい回から）'));
  for (const e of bank.exams()) parts.push(examCard(e));
  host.replaceChildren(...parts);
}

function emptyHome() {
  const s = sync.status();
  const busy = s.state === 'syncing' && s.progress;
  return h('div', { class: 'empty' },
    h('p', { class: 'empty-title' }, busy ? '問題集を受け取っているよ' : '問題集がまだ入っていないよ'),
    busy ? h('p', {}, s.progress) : h('ol', {},
      h('li', {}, 'PC：データ → 「問題集のファイルを選ぶ」で取り込む'),
      h('li', {}, 'スマホ：データ → ログインすると、PC で取り込んだ問題集が届く')),
    h('button', { type: 'button', class: 'btn btn-primary', onclick: () => nav.show('data') }, 'データの画面へ'));
}

/** @param {NonNullable<ReturnType<typeof activeExam>>} a */
function resumePanel(a) {
  const exam = bank.exam(a.examId);
  if (!exam) return null;
  const left = a.startedAt + bank.examMs(exam) - Date.now();
  const answered = Object.keys(a.answers ?? {}).length;
  const total = bank.examQuestions(exam).length;
  return h('section', { class: 'panel panel-accent' },
    h('h2', {}, `続きから：${exam.title} 本番形式`),
    h('p', { class: 'muted' }, `答えた ${answered}/${total} 問・${left > 0 ? `残り ${mmss(left / 1000)}` : `${exam.minutes}分を過ぎています`}`),
    h('div', { class: 'btn-row' },
      h('button', {
        type: 'button', class: 'btn',
        onclick: async () => {
          const v = await openDialog({
            title: '途中の答えを消す？', body: `${exam.title} の本番形式の途中の答え（${answered} 問）を消して、やめるよ。`,
            actions: [{ label: 'やめない', value: 'no', autofocus: true }, { label: '消してやめる', value: 'yes', variant: 'danger' }],
          });
          if (v === 'yes') { discardActive(); renderHome(); }
        },
      }, 'やめる'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => resumeExam('home') }, '続ける')));
}

function todayPanel() {
  const t = records.today();
  const all = bank.allQuestions();
  const tried = all.filter((r) => records.qstat(r.q.id)).length;
  return h('section', { class: 'tiles', 'aria-label': '今の数' },
    h('div', { class: 'tile' }, h('small', {}, '今日解いた'), h('b', {}, String(t.n), h('small', {}, ' 問'))),
    h('div', { class: 'tile' }, h('small', {}, '今日の正答率'), h('b', {}, t.n ? `${Math.round((t.ok / t.n) * 100)}` : '—', h('small', {}, t.n ? ' %' : ''))),
    h('div', { class: 'tile' }, h('small', {}, '解いた問題'), h('b', {}, String(tried), h('small', {}, ` /${all.length}`))));
}

function quickPanel() {
  const all = bank.allQuestions().map((r) => r.q.id);
  const wrong = all.filter((id) => records.lastResult(id) === false);
  const fresh = all.filter((id) => records.lastResult(id) === null);
  const flags = all.filter((id) => records.isFlagged(id));
  /** @param {string} label @param {string[]} ids @param {string} title @param {boolean} [shuffle] */
  const btn = (label, ids, title, shuffle = false) => h('button', {
    type: 'button', class: 'btn', disabled: !ids.length,
    onclick: () => startPractice(shuffle ? bank.shuffle(ids).slice(0, 10) : ids, { title, from: 'home' }),
  }, label);
  return h('section', { class: 'panel' },
    h('h2', {}, 'すぐ練習'),
    h('div', { class: 'btn-row' },
      btn(`間違えた問題（${wrong.length}）`, wrong, '間違えた問題'),
      btn('ランダム 10 問', all, 'ランダム 10 問', true),
      btn(`まだ解いていない（${fresh.length}）`, fresh, 'まだ解いていない問題'),
      btn(`見直し印（${flags.length}）`, flags, '見直し印の問題')),
    h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => nav.show('practice') }, '範囲を選んで練習する →'));
}

/** @param {import('../bank.js').Exam} e */
function examCard(e) {
  const qs = bank.examQuestions(e);
  const tried = qs.filter((q) => records.qstat(q.id));
  const ok = tried.filter((q) => records.lastResult(q.id)).length;
  const ss = records.sessionsOf(e.id);
  const best = ss.reduce((/** @type {typeof ss[0]|null} */ m, s) => (!m || s.correct > m.correct ? s : m), null);
  const explained = qs.filter((q) => q.explanation).length;
  return h('article', { class: 'exam-card' },
    h('div', { class: 'row row-between' },
      h('h3', {}, e.title),
      best ? h('span', { class: `badge ${isPass(best) ? 'badge-ok' : 'badge-warn'}` }, `ベスト ${best.correct}/${best.total}`) : h('span', { class: 'badge' }, '本番形式はまだ')),
    h('p', { class: 'meta' },
      '解いた ', h('b', {}, `${tried.length}/${qs.length}`), ' 問',
      tried.length ? `・いまの正解 ${ok} 問` : '',
      ss.length ? `・本番形式 ${ss.length} 回` : '',
      explained ? `・解説 ${explained} 問` : ''),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn', onclick: () => startPractice(qs.map((q) => q.id), { title: `${e.title} 練習`, from: 'home' }) }, '練習（1 問ずつ）'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => startExam(e.id, 'home') }, `本番形式（${e.minutes}分）`)),
    ss.length ? h('button', { type: 'button', class: 'btn btn-ghost btn-sm', onclick: () => showResult(ss[0].id, 'home') }, `前回の結果（${ss[0].correct}/${ss[0].total}）を見る`) : null);
}
