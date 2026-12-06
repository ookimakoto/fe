// @ts-check
// 成績（S05）：全体の数・系ごと・分野ごと・回ごと・本番形式の記録

import { h, byId, shortDate } from './dom.js';
import { barRow } from './render.js';
import * as nav from './nav.js';
import * as bank from '../bank.js';
import * as records from '../records.js';
import { isPass } from '../score.js';
import { showResult, startPractice } from './question.js';

export function renderStats() {
  const host = byId('screen-stats');
  if (!bank.hasBank()) {
    host.replaceChildren(h('div', { class: 'empty' },
      h('p', { class: 'empty-title' }, 'まだ成績がないよ'),
      h('p', {}, '問題集を取り込んで解くと、ここに出るよ。'),
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => nav.show('data') }, 'データの画面へ')));
    return;
  }
  const all = bank.allQuestions();
  const tried = all.filter((r) => records.qstat(r.q.id));
  const okNow = tried.filter((r) => records.lastResult(r.q.id)).length;
  const ss = records.sessions();

  /** 直近の正誤で数える @param {(r: import('../bank.js').QRef) => boolean} pick */
  const count = (pick) => {
    const list = all.filter(pick);
    const t = list.filter((r) => records.qstat(r.q.id));
    const ok = t.filter((r) => records.lastResult(r.q.id)).length;
    return { total: list.length, tried: t.length, ok };
  };

  const tiles = h('section', { class: 'tiles', 'aria-label': '全体' },
    h('div', { class: 'tile' }, h('small', {}, '解いた問題'), h('b', {}, String(tried.length), h('small', {}, ` /${all.length}`))),
    h('div', { class: 'tile' }, h('small', {}, 'いまの正答率'), h('b', {}, tried.length ? String(Math.round((okNow / tried.length) * 100)) : '—', h('small', {}, tried.length ? ' %' : ''))),
    h('div', { class: 'tile' }, h('small', {}, '本番形式'), h('b', {}, String(ss.length), h('small', {}, ' 回'))));

  const cats = h('section', { class: 'panel' }, h('h2', {}, '分野ごと'),
    ...Object.entries(bank.CATEGORIES).map(([k, label]) => {
      const c = count((r) => r.q.cat === k);
      return barRow(label, c.ok, c.tried, c.tried ? `${c.ok}/${c.tried}（全${c.total}）` : `まだ（全${c.total}）`);
    }));

  const fields = h('section', { class: 'panel' }, h('h2', {}, '系ごと（それぞれの問題の最新の答えで）'),
    ...Object.entries(bank.FIELDS).map(([k, f]) => {
      const c = count((r) => bank.fieldOf(r.q.cat) === k);
      return barRow(f.label, c.ok, c.tried, c.tried ? `${c.ok}/${c.tried}（全${c.total}）` : `まだ（全${c.total}）`);
    }));

  const exams = h('section', { class: 'panel' }, h('h2', {}, '回ごと'),
    ...bank.exams().map((e) => {
      const c = count((r) => r.exam.id === e.id);
      const best = records.sessionsOf(e.id).reduce((m, s) => Math.max(m, s.correct), -1);
      return barRow(e.title, c.ok, c.tried, `${c.ok}/${c.tried}${best >= 0 ? `・ベスト${best}問` : ''}`);
    }));

  const wrong = all.filter((r) => records.lastResult(r.q.id) === false).map((r) => r.q.id);
  const weak = h('section', { class: 'panel' }, h('h2', {}, '苦手をつぶす'),
    h('p', { class: 'muted' }, wrong.length ? `前回まちがえた問題が ${wrong.length} 問あるよ。` : 'いま、まちがえたままの問題はないよ。'),
    wrong.length ? h('button', { type: 'button', class: 'btn btn-primary', onclick: () => startPractice(wrong, { title: 'まちがえた問題', from: 'stats' }) }, `まちがえた ${wrong.length} 問を練習する`) : null);

  const hist = h('section', { class: 'panel' }, h('h2', {}, '本番形式の記録'),
    ss.length
      ? h('ul', { class: 'list-plain' }, ss.slice(0, 30).map((s) => h('li', {},
        h('button', { type: 'button', class: 'history-item', onclick: () => showResult(s.id, 'stats') },
          h('span', {}, `${bank.exam(s.exam_id)?.title ?? s.exam_id}`, h('br'), h('small', { class: 'muted' }, `${shortDate(s.finished_at)}・正答率 ${Math.round(s.score)}%`)),
          h('b', { class: isPass(s) ? 'is-pass' : 'is-fail' }, `${s.correct}/${s.total}`)))))
      : h('p', { class: 'muted' }, 'まだないよ。ホームの回のカードの「本番形式」で解いてみよう。'));

  host.replaceChildren(h('h2', { class: 'h2' }, '成績'), tiles, fields, cats, exams, weak, hist);
}
