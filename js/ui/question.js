// @ts-check
// 問題を解く画面（S03・S04）
//   練習：1 問ずつ、選んだらすぐ正解と解説。答えたら選択肢に幕がかかり、幕のどこを押しても次の問題へ
//   本番形式：1 回分（修了試験は 60 問・90 分、公開問題は 20 問・30 分）。答えは最後まで出さず、採点して結果へ。途中は localStorage の fe:active に残す
//   見直し：結果から、自分の答えと正解・解説を 1 問ずつ（選択肢の幕を押すと次の問題へ）

import { h, byId, icon, mmss, isTypingTarget, shortDate } from './dom.js';
import { openDialog } from './dialog.js';
import { toast } from './toast.js';
import { inline, blocks, figure, figImage, overlayOpen, barRow } from './render.js';
import * as nav from './nav.js';
import * as bank from '../bank.js';
import * as records from '../records.js';
import { scoreExam, fmtScore, passCount } from '../score.js';

const ACTIVE_KEY = 'fe:active';

/**
 * @typedef {Object} Run
 * @property {'practice'|'exam'|'review'} kind
 * @property {string} title
 * @property {string[]} qids
 * @property {number} i
 * @property {Record<string, string>} answers   練習：この回で選んだもの／本番：今の選択／見直し：結果の答え
 * @property {Record<string, boolean>} results  練習の正誤
 * @property {string} from                      終わったら戻る画面
 * @property {string} [examId]
 * @property {number} [startedAt]
 * @property {boolean} [askedTimeUp]
 * @property {string} [sessionId]
 */

/** @type {Run|null} */
let run = null;
let timerId = 0;
let resultBack = 'home';
/** @type {{ choices?: HTMLElement, feedback?: HTMLElement, bar?: HTMLElement, timer?: HTMLElement, flag?: HTMLElement }} */
let els = {};
/** 幕が出てから、指やマウスで押して次へ進めるようになるまでの時間（ms）。指が 2 回当たって、結果を見ないまま進んだり 1 問とばしたりしないように */
const NEXT_GUARD_MS = 400;
/** 幕を出した時刻（performance.now） */
let veilAt = 0;

/** @param {unknown} e */
const msg = (e) => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------- 本番形式の途中（fe:active）

/** @returns {{ examId: string, startedAt: number, answers: Record<string, string>, i: number, askedTimeUp: boolean }|null} */
export function activeExam() {
  try {
    const v = JSON.parse(localStorage.getItem(ACTIVE_KEY) ?? 'null');
    return v && typeof v.examId === 'string' && typeof v.startedAt === 'number' ? v : null;
  } catch { return null; }
}
function saveActive() {
  if (!run || run.kind !== 'exam') return;
  try {
    localStorage.setItem(ACTIVE_KEY, JSON.stringify({ examId: run.examId, startedAt: run.startedAt, answers: run.answers, i: run.i, askedTimeUp: !!run.askedTimeUp }));
  } catch { /* 入らなくても、画面の中では続けられる */ }
}
export function discardActive() { localStorage.removeItem(ACTIVE_KEY); }

// ---------------------------------------------------------------- 始める

/** @param {string[]} qids @param {{ title?: string, from?: string }} [opts] */
export function startPractice(qids, opts = {}) {
  const list = qids.filter((id) => bank.ref(id));
  if (!list.length) { toast('この範囲には問題がありません'); return; }
  run = { kind: 'practice', title: opts.title ?? '練習', qids: list, i: 0, answers: {}, results: {}, from: opts.from ?? nav.current() };
  enter();
}

/** @param {string} examId @param {string} [from] */
export async function startExam(examId, from) {
  const active = activeExam();
  if (active) {
    const t = bank.exam(active.examId)?.title ?? active.examId;
    const v = await openDialog({
      title: '途中の本番形式があります',
      body: `${t} の本番形式が途中です。新しく始めると、途中の答えは消えます。`,
      actions: [
        { label: 'やめる', value: 'cancel', variant: 'ghost' },
        { label: '新しく始める', value: 'new', variant: 'danger' },
        { label: '続きから', value: 'resume', variant: 'primary', autofocus: true },
      ],
    });
    if (v === 'resume') { resumeExam(from); return; }
    if (v !== 'new') return;
  }
  const exam = bank.exam(examId);
  if (!exam) { toast('この回の問題が見つかりません', { tone: 'danger' }); return; }
  run = {
    kind: 'exam', title: `${exam.title} 本番形式`, qids: bank.examQuestions(exam).map((q) => q.id), i: 0, answers: {}, results: {},
    from: from ?? nav.current(), examId, startedAt: Date.now(), askedTimeUp: false,
  };
  saveActive();
  enter();
}

/** @param {string} [from] */
export function resumeExam(from) {
  const a = activeExam();
  const exam = a ? bank.exam(a.examId) : null;
  if (!a || !exam) { discardActive(); toast('続きの本番形式が見つかりませんでした'); nav.refresh(); return; }
  const qids = bank.examQuestions(exam).map((q) => q.id);
  run = {
    kind: 'exam', title: `${exam.title} 本番形式`, qids, i: Math.max(0, Math.min(qids.length - 1, a.i ?? 0)),
    answers: a.answers ?? {}, results: {}, from: from ?? nav.current(), examId: a.examId, startedAt: a.startedAt, askedTimeUp: !!a.askedTimeUp,
  };
  enter();
}

/** 結果の画面から、1 問ずつ見直す @param {string} sessionId @param {number} [i] */
export function openReview(sessionId, i = 0) {
  const s = records.session(sessionId);
  const exam = s ? bank.exam(s.exam_id) : null;
  if (!s || !exam) return;
  run = {
    kind: 'review', title: `${exam.title} の見直し`, qids: bank.examQuestions(exam).map((q) => q.id), i,
    answers: { ...s.answers }, results: {}, from: resultBack, sessionId,
  };
  enter();
}

function enter() {
  nav.show('run');
  draw();
  window.clearInterval(timerId);
  if (run?.kind === 'exam') { tick(); timerId = window.setInterval(tick, 1000); }
}

/** @param {string} [to] */
function exit(to) {
  window.clearInterval(timerId);
  const from = run?.from ?? 'home';
  run = null;
  els = {};
  byId('screen-run').replaceChildren();
  nav.show(to ?? (from === 'run' ? 'home' : from));
}

// ---------------------------------------------------------------- 描く

function draw() {
  if (!run) return;
  const host = byId('screen-run');
  const r = bank.ref(run.qids[run.i]);
  if (!r) {
    host.replaceChildren(topBar(), h('div', { class: 'empty' }, h('p', { class: 'empty-title', text: 'この問題が見つかりません' }), h('p', { text: '問題集が入れ替わったかもしれません。' })));
    return;
  }
  els.choices = choicesView(r.q);
  els.feedback = feedbackView(r);
  els.bar = runBar();
  host.replaceChildren(topBar(), questionView(r), els.choices, els.feedback, els.bar);
  // 残り時間は描き直すと空になるので、次の 1 秒を待たずにすぐ入れる（前は問題を移るたびに最大 1 秒消えていた）
  if (run.kind === 'exam') tick();
  window.scrollTo(0, 0);
}

function topBar() {
  const r = /** @type {Run} */ (run);
  const qid = r.qids[r.i];
  const close = h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': r.kind === 'exam' ? '中断する' : '閉じる', onclick: onClose }, icon('close', 20));
  els.timer = r.kind === 'exam' ? h('span', { class: 'timer', role: 'timer' }) : undefined;
  els.flag = h('button', {
    type: 'button', class: 'btn btn-ghost btn-sm flag-btn', 'aria-pressed': String(records.isFlagged(qid)),
    'aria-label': '見直し印', title: '見直し印', onclick: onFlag,
  }, icon('flag', 20));
  return h('div', { class: 'run-top' },
    close,
    h('div', { class: 'run-title' }, r.title),
    h('span', { class: 'run-pos' }, `${r.i + 1}/${r.qids.length}`),
    els.timer ?? null,
    els.flag);
}

/** @param {import('../bank.js').QRef} r */
function questionView({ exam, q }) {
  const parts = [];
  parts.push(h('div', { class: 'q-where' },
    h('span', { class: 'badge' }, exam.title),
    h('span', { class: 'badge' }, bank.CATEGORIES[q.cat] ?? q.cat),
    run?.kind === 'practice' ? lastBadge(q.id) : null));
  parts.push(h('div', { class: 'q-text' },
    h('p', { class: 'q-stem' }, h('span', { class: 'q-no' }, `問${q.no}`), ' ', ...inline(q.stem)),
    ...blocks(q.body)));
  if (q.choiceFig) parts.push(figure(q.choiceFig, '選択肢の図'));
  // 出典は問題文のすぐ下に置く（答えて解説が出ても動かない場所。2026-12-06：iPhone の大きさで測ったら、解説の下に置くと答えるたびにずれた）
  parts.push(sourceView({ exam, q }));
  return h('div', { class: 'stack' }, ...parts);
}

/** 出典（IPA の求め：年度・試験区分・問番号と、手を入れたこと） @param {{ exam: import('../bank.js').Exam, q: import('../bank.js').Question }} r */
function sourceView({ exam, q }) {
  return h('p', { class: 'q-source' }, `出典：${exam.source} 問${q.no}（PDF の文を打ち直し、レイアウトを変えています）`);
}

/** @param {string} qid */
function lastBadge(qid) {
  const s = records.qstat(qid);
  if (!s) return h('span', { class: 'badge' }, 'はじめて');
  return h('span', { class: `badge ${s.last ? 'badge-ok' : 'badge-ng'}` }, `前回${s.last ? '○' : '×'}（${s.ok}/${s.n}）`);
}

/**
 * 選択肢の欄。答えが出ているとき（練習で答えたあと・見直し）は、上に半透明の幕をかけて、幕のどこを押しても次の問題へ
 * （2026-12-05 ユーザーの希望。単語カードのクイズと同じ動き）。本番形式は採点まで選び直せるので、幕は出さない。
 * 幕そのものを 1 つのボタンにして、キーボード（Enter・Space）と読み上げでも使えるようにする。
 * 選択肢の下に「正解！／ざんねん…」と「次の問題へ ›」を並べる（選択肢の文が長いので、単語カードのようにまん中に置くと文が隠れる）。
 * 答えたときに画面を動かさなくても、押した所のすぐ下で結果がわかるように（2026-12-06：文が動いて読みにくい、と言われた）
 * @param {import('../bank.js').Question} q
 */
function choicesView(q) {
  const r = /** @type {Run} */ (run);
  const chosen = r.answers[q.id] ?? null;
  const reveal = r.kind === 'review' || (r.kind === 'practice' && chosen != null);
  const group = choiceButtons(q, chosen, reveal);
  if (!reveal) return h('div', { class: 'choice-area' }, group);
  veilAt = performance.now();
  const step = nextStep();
  const ok = chosen === q.answer;
  // 結果の文は下の答え合わせの欄にもあり、フォーカスはそちらに移すので、読み上げでは読まない（幕の名前は「次の問題へ」だけ）
  const result = h('span', { class: `veil-result ${ok ? 'is-ok' : 'is-ng'}`, 'aria-hidden': 'true' },
    chosen == null ? `正解は ${q.answer}` : ok ? '正解！' : `ざんねん… 正解は ${q.answer}`);
  return h('div', { class: 'choice-area has-veil' }, group,
    h('button', { type: 'button', class: 'veil', onclick: onVeilClick },
      h('span', { class: 'veil-strip' }, result, h('span', { class: 'veil-label' }, step.last ? step.label : '次の問題へ'))));
}

/** @param {import('../bank.js').Question} q @param {string|null} chosen @param {boolean} reveal */
function choiceButtons(q, chosen, reveal) {
  const kOnly = !!q.choiceFig;
  const head = q.table?.head ?? [];
  const items = q.table
    ? q.table.rows.map((x) => ({ k: x.k, t: '', cells: x.cells }))
    : q.choices.map((c) => ({ k: c.k, t: c.t, fig: c.fig, cells: /** @type {string[]|null} */ (null) }));
  return h('div', { class: `choices${kOnly ? ' choices-k-only' : ''}${reveal ? ' is-done' : ''}`, role: 'group', 'aria-label': '選択肢' },
    items.map((c, n) => {
      const isAns = c.k === q.answer;
      const mark = reveal ? (isAns ? ' is-correct' : c.k === chosen ? ' is-wrong' : '') : '';
      return h('button', {
        type: 'button', class: `choice${mark}`, dataset: { k: c.k },
        'aria-pressed': reveal ? null : String(chosen === c.k), 'aria-disabled': reveal ? 'true' : null,
        'aria-keyshortcuts': String(n + 1), onclick: () => choose(c.k),
      },
      h('span', { class: 'choice-k' }, c.k),
      kOnly ? null : 'fig' in c && c.fig ? h('span', { class: 'choice-t' }, figImage(c.fig, `選択肢${c.k}の図`)) : c.cells
        ? h('span', { class: 'choice-t choice-cells' }, c.cells.map((v, j) =>
          h('span', { class: `cell${v === '正' ? ' is-sei' : v === '誤' ? ' is-go' : ''}` }, h('small', {}, head[j] ?? ''), h('b', {}, ...inline(v)))))
        : h('span', { class: 'choice-t' }, ...inline(c.t)),
      reveal && isAns ? h('span', { class: 'sr-only' }, '（正解）') : null,
      reveal && !isAns && c.k === chosen ? h('span', { class: 'sr-only' }, '（あなたの答え）') : null);
    }));
}

/** @param {import('../bank.js').QRef} ref */
function feedbackView({ q }) {
  const r = /** @type {Run} */ (run);
  const chosen = r.answers[q.id] ?? null;
  const show = r.kind === 'review' || (r.kind === 'practice' && chosen != null);
  if (!show) return h('div', { hidden: true });
  const ok = chosen === q.answer;
  const head = chosen == null ? `答えていません。正解は ${q.answer}` : ok ? '正解！' : `ざんねん… 正解は ${q.answer}`;
  return h('div', { class: `feedback ${ok ? 'is-ok' : 'is-ng'}`, tabindex: '-1' },
    h('p', { class: 'feedback-head' }, head),
    r.kind === 'review' && chosen && !ok ? h('p', { class: 'note' }, `あなたの答え：${chosen}`) : null,
    q.explanation
      ? h('p', { class: 'explanation', text: q.explanation })
      : h('p', { class: 'muted', text: '解説はまだありません（あとで足します）。' }),
    q.explanation ? h('p', { class: 'note', text: 'Claude が書いた解説です（公式の解説ではありません）。' }) : null);
}

/**
 * 「次へ」で動くこと（下の帯のボタンと、選択肢の幕で同じ）。最後の問題では、本番は採点へ・練習はおわる・見直しは結果へ
 * @returns {{ last: boolean, label: string, fn: () => void }}
 */
function nextStep() {
  const r = /** @type {Run} */ (run);
  if (r.i < r.qids.length - 1) return { last: false, label: '次へ →', fn: () => go(r.i + 1) };
  if (r.kind === 'exam') return { last: true, label: '採点へ', fn: () => { confirmFinish(); } };
  if (r.kind === 'practice') return { last: true, label: 'おわる', fn: () => { endPractice(); } };
  return { last: true, label: '結果へ', fn: () => showResult(r.sessionId ?? '') };
}

function runBar() {
  const r = /** @type {Run} */ (run);
  const answeredHere = r.answers[r.qids[r.i]] != null;
  const prev = h('button', { type: 'button', class: 'btn', disabled: r.i === 0, 'aria-keyshortcuts': 'ArrowLeft', onclick: () => go(r.i - 1) }, '← 前');
  const grid = h('button', { type: 'button', class: 'btn btn-grid', 'aria-label': '問題の一覧', title: '問題の一覧', onclick: openGrid }, icon('grid', 20));
  const step = nextStep();
  const primary = step.last || (r.kind === 'practice' && answeredHere);
  // → キーで進めるのは最後の問題の前まで（最後の問題では → キーは何もしない）
  const next = h('button', { type: 'button', class: `btn${primary ? ' btn-primary' : ''}`, 'aria-keyshortcuts': step.last ? null : 'ArrowRight', onclick: step.fn }, step.label);
  return h('div', { class: 'run-bar' }, h('div', { class: 'run-bar-inner' }, prev, grid, next));
}

// ---------------------------------------------------------------- 操作

/** @param {number} i */
function go(i) {
  if (!run) return;
  run.i = Math.max(0, Math.min(run.qids.length - 1, i));
  saveActive();
  draw();
}

/**
 * 選択肢の幕を押したとき：下の帯の「次へ」と同じ。指やマウスで押したとき（detail が 1 以上）は、幕が出てから 0.4 秒は進まない
 * （答えをタップした指が 2 回当たって結果を見ないまま進んだり、見直しで次の問題の幕まで押して 1 問とばしたりしないように。
 *   キーボードの Enter・Space はすぐ進む）
 * @param {MouseEvent} e
 */
function onVeilClick(e) {
  if (!run) return;
  if (e.detail > 0 && performance.now() - veilAt < NEXT_GUARD_MS) return;
  nextStep().fn();
}

/** @param {string} k */
async function choose(k) {
  if (!run) return;
  const r = bank.ref(run.qids[run.i]);
  if (!r) return;
  const q = r.q;
  if (run.kind === 'review') return;
  if (run.kind === 'practice') {
    if (run.answers[q.id] != null) return;
    const correct = k === q.answer;
    run.answers[q.id] = k;
    run.results[q.id] = correct;
    refreshAnswer(r, k);
    try {
      await records.addAttempts([{ qid: q.id, choice: k, correct, mode: 'practice' }]);
    } catch (e) {
      toast(`記録を保存できませんでした：${msg(e)}`, { tone: 'danger' });
    }
    return;
  }
  run.answers[q.id] = k;
  saveActive();
  refreshAnswer(r, k);
}

/**
 * 選択肢・答え合わせ・下の帯だけ描き直す（問題文や図は描き直さない＝画面が跳ねない）。
 * 答えても画面は動かさない（前は解説まで自動でゆっくり動かしていたが、iPhone で文が動いて読みにくかった。2026-12-06）。
 * 結果は選択肢の色と、すぐ下の「正解！／ざんねん…」でわかる。解説は自分で下へ動かして読む
 * @param {import('../bank.js').QRef} r @param {string} k
 */
function refreshAnswer(r, k) {
  const c = choicesView(r.q); els.choices?.replaceWith(c); els.choices = c;
  const f = feedbackView(r); els.feedback?.replaceWith(f); els.feedback = f;
  const b = runBar(); els.bar?.replaceWith(b); els.bar = b;
  if (!f.hidden) f.focus({ preventScroll: true });
  else /** @type {HTMLElement|null} */ (c.querySelector(`[data-k="${k}"]`))?.focus({ preventScroll: true });
}

async function onFlag() {
  if (!run) return;
  const qid = run.qids[run.i];
  try {
    const on = await records.toggleFlag(qid);
    els.flag?.setAttribute('aria-pressed', String(on));
    toast(on ? '見直し印をつけたよ' : '見直し印を外したよ', { ms: 1500 });
  } catch (e) {
    toast(`保存できませんでした：${msg(e)}`, { tone: 'danger' });
  }
}

async function onClose() {
  if (!run) return;
  if (run.kind === 'exam') {
    const v = await openDialog({
      title: '本番形式を中断する？',
      body: '答えはこの端末に残るので、ホームの「続きから」で再開できるよ（時間は止まらずに進むよ）。',
      actions: [
        { label: '答えを消してやめる', value: 'discard', variant: 'danger' },
        { label: '中断する', value: 'pause' },
        { label: '続ける', value: 'stay', variant: 'primary', autofocus: true },
      ],
    });
    if (v === 'pause') { saveActive(); exit(); }
    else if (v === 'discard') { discardActive(); exit(); }
    return;
  }
  if (run.kind === 'review') { showResult(run.sessionId ?? ''); return; }
  exit();
}

async function openGrid() {
  if (!run) return;
  const r = run;
  let jump = -1;
  const grid = h('div', { class: 'qgrid' });
  r.qids.forEach((qid, n) => {
    const ref = bank.ref(qid);
    const a = r.answers[qid];
    let cls = 'qcell';
    let state = '';
    if (r.kind === 'exam') { if (a) { cls += ' is-answered'; state = '答えた'; } else state = 'まだ'; }
    else if (r.kind === 'practice') { if (qid in r.results) { cls += r.results[qid] ? ' is-ok' : ' is-ng'; state = r.results[qid] ? '正解' : '不正解'; } }
    else if (ref) { const ok = a === ref.q.answer; cls += ok ? ' is-ok' : ' is-ng'; state = ok ? '正解' : '不正解'; }
    if (n === r.i) cls += ' is-current';
    const flagged = records.isFlagged(qid);
    if (flagged) cls += ' is-flag';
    grid.append(h('button', {
      type: 'button', class: cls, 'aria-current': n === r.i ? 'true' : null,
      'aria-label': `${n + 1}問目${state ? `・${state}` : ''}${flagged ? '・見直し印' : ''}`,
      onclick: (/** @type {Event} */ e) => { jump = n; /** @type {HTMLElement} */ (e.currentTarget).closest('dialog')?.close(); },
    }, String(n + 1)));
  });
  const left = r.qids.filter((q) => !r.answers[q]).length;
  const legend = r.kind === 'exam'
    ? h('p', { class: 'note' }, `まだ答えていない問題：${left} 問。黄緑＝答えた、黄色の点＝見直し印。`)
    : h('p', { class: 'note' }, '緑＝正解、赤＝不正解、黄色の点＝見直し印。');
  const v = await openDialog({
    title: '問題の一覧',
    content: h('div', { class: 'stack' }, legend, grid),
    actions: r.kind === 'exam'
      ? [{ label: '閉じる', value: 'close' }, { label: '採点する', value: 'finish', variant: 'primary' }]
      : [{ label: '閉じる', value: 'close', autofocus: true }],
  });
  if (jump >= 0) go(jump);
  else if (v === 'finish') confirmFinish();
}

async function endPractice() {
  if (!run) return;
  const r = run;
  const done = Object.keys(r.results);
  const ok = done.filter((k) => r.results[k]).length;
  const wrong = done.filter((k) => !r.results[k]);
  /** @type {import('./dialog.js').DialogAction[]} */
  const actions = [{ label: '続ける', value: 'stay', variant: 'ghost' }, { label: 'おわる', value: 'end', autofocus: !wrong.length }];
  if (wrong.length) actions.push({ label: `間違えた ${wrong.length} 問をもう一度`, value: 'again', variant: 'primary', autofocus: true });
  const v = await openDialog({
    title: '練習おつかれさま',
    body: done.length ? `${done.length} 問中 ${ok} 問正解（${Math.round((ok / done.length) * 100)}%）` : 'まだ 1 問も答えていないよ。',
    actions,
  });
  if (v === 'again') startPractice(wrong, { title: '間違えた問題をもう一度', from: r.from });
  else if (v === 'end') exit();
}

async function confirmFinish() {
  if (!run || run.kind !== 'exam') return;
  const r = run;
  const left = r.qids.filter((q) => !r.answers[q]).length;
  const v = await openDialog({
    title: '採点する？',
    body: left ? `まだ答えていない問題が ${left} 問あるよ。` : `${r.qids.length} 問ぜんぶ答えたね。`,
    actions: [{ label: '戻る', value: 'back' }, { label: '採点する', value: 'ok', variant: 'primary', autofocus: true }],
  });
  if (v === 'ok') await finishExam();
}

/** 採点して保存している間は true（2 回押しても結果を 2 件にしない） */
let finishing = false;

async function finishExam() {
  if (finishing || !run || run.kind !== 'exam' || !run.examId) return;
  finishing = true;
  try { await saveExamResult(run); } finally { finishing = false; }
}

/** @param {Run} r */
async function saveExamResult(r) {
  const exam = bank.exam(r.examId ?? '');
  if (!exam) return;
  const answers = { ...r.answers };
  const res = scoreExam(exam, answers);
  const sessionId = records.uuid();
  const finished = Date.now();
  const startedAt = r.startedAt ?? finished;
  const at = new Date(finished).toISOString();
  try {
    await records.addAttempts(bank.examQuestions(exam).map((q) => ({
      qid: q.id, choice: answers[q.id] ?? null, correct: answers[q.id] === q.answer, mode: /** @type {'exam'} */ ('exam'), sessionId, at,
    })));
    await records.addSession({
      id: sessionId, exam_id: exam.id, started_at: new Date(startedAt).toISOString(), finished_at: at,
      score: res.score, correct: res.correct, total: res.total, timed_out: finished - startedAt > bank.examMs(exam), answers,
    });
  } catch (e) {
    toast(`結果を保存できませんでした：${msg(e)}`, { tone: 'danger' });
    return;
  }
  window.clearInterval(timerId);
  discardActive();
  showResult(sessionId, r.from);
}

function tick() {
  if (!run || run.kind !== 'exam' || !els.timer) return;
  const left = (run.startedAt ?? Date.now()) + bank.examMs(bank.exam(run.examId ?? '')) - Date.now();
  if (left > 0) {
    els.timer.textContent = `残り ${mmss(Math.ceil(left / 1000))}`;
    els.timer.className = `timer${left < 5 * 60 * 1000 ? ' is-low' : ''}`;
    return;
  }
  els.timer.textContent = `時間切れ +${mmss(-left / 1000)}`;
  els.timer.className = 'timer is-over';
  // ほかのダイアログ（採点する？・問題の一覧）や図の拡大が開いている間は、時間切れのお知らせを待つ。
  // 重ねて出すと、採点したあとも下のダイアログが結果の画面に残る（2026-12-07 に直した）
  if (!run.askedTimeUp && !overlayOpen()) {
    run.askedTimeUp = true;
    saveActive();
    timeUp();
  }
}

async function timeUp() {
  const v = await openDialog({
    title: `${(bank.exam(run?.examId ?? '')?.minutes ?? 90)}分たったよ`,
    body: '本番ならここで終わり。採点する？（このまま続けて解くこともできるよ）',
    actions: [{ label: '続ける', value: 'stay' }, { label: '採点する', value: 'finish', variant: 'primary', autofocus: true }],
  });
  if (v === 'finish') await finishExam();
}

// ---------------------------------------------------------------- 結果（S04）

/** @param {string} sessionId @param {string} [from] */
export function showResult(sessionId, from) {
  window.clearInterval(timerId);
  if (from) resultBack = from === 'run' ? 'home' : from;
  run = null;
  els = {};
  nav.show('run');
  const host = byId('screen-run');
  const back = () => { byId('screen-run').replaceChildren(); nav.show(resultBack); };
  const top = h('div', { class: 'run-top' },
    h('button', { type: 'button', class: 'btn btn-ghost btn-sm', 'aria-label': '閉じる', onclick: back }, icon('close', 20)),
    h('div', { class: 'run-title' }, '本番形式の結果'));
  const s = records.session(sessionId);
  const exam = s ? bank.exam(s.exam_id) : null;
  if (!s || !exam) {
    host.replaceChildren(top, h('div', { class: 'empty' }, h('p', { class: 'empty-title', text: '結果が見つかりません' }),
      h('p', { text: s ? 'この回の問題が端末にありません。データの画面で問題集を取り込むか、同期してね。' : '' })));
    return;
  }
  // 問題集が直っても、記録した時の正解の数で合否を出す（結果の画面と成績の画面で食いちがわないように）
  const res = scoreExam(exam, s.answers);
  const need = passCount(s.total);
  const pass = s.correct >= need;
  const used = Math.max(0, Date.parse(s.finished_at) - Date.parse(s.started_at)) / 1000;

  const scoreBox = h('section', { class: 'panel' },
    h('div', { class: `score ${pass ? 'is-pass' : 'is-fail'}` },
      h('p', { class: 'muted' }, `${exam.title}・${shortDate(s.finished_at)}`),
      h('p', { class: 'score-num' }, String(s.correct), h('small', {}, ` / ${s.total} 問`)),
      h('p', { class: 'score-line' }, pass ? `合格ライン（${s.total}問中${need}問）を超えたよ！` : `合格ライン（${s.total}問中${need}問）まで、あと ${need - s.correct} 問`),
      h('p', { class: 'muted' }, `正答率 ${fmtScore(s.score)}%・かかった時間 ${mmss(used)}${s.timed_out ? `（${exam.minutes}分を過ぎて採点）` : ''}`)));

  const fields = h('section', { class: 'panel' }, h('h2', {}, '系ごと'),
    ...Object.entries(bank.FIELDS).map(([, f]) => {
      const qs = exam.questions.filter((q) => f.cats.includes(q.cat));
      const ok = qs.filter((q) => s.answers[q.id] === q.answer).length;
      return qs.length ? barRow(f.label, ok, qs.length, `${ok}/${qs.length}`) : null;
    }).filter((x) => !!x));

  const cats = h('section', { class: 'panel' }, h('h2', {}, '分野ごと'),
    ...Object.keys(bank.CATEGORIES).filter((k) => res.byCat[k]).map((k) => {
      const c = res.byCat[k];
      return barRow(bank.CATEGORIES[k], c.ok, c.n, `${c.ok}/${c.n}`);
    }));

  const grid = h('div', { class: 'qgrid' });
  const wrongIds = [];
  exam.questions.forEach((q, idx) => {
    const ok = s.answers[q.id] === q.answer;
    if (!ok) wrongIds.push(q.id);
    grid.append(h('button', {
      type: 'button', class: `qcell ${ok ? 'is-ok' : 'is-ng'}`, 'aria-label': `${idx + 1}問目・${ok ? '正解' : '不正解'}`,
      onclick: () => openReview(s.id, idx),
    }, String(idx + 1)));
  });
  const list = h('section', { class: 'panel' }, h('h2', {}, '1 問ずつ見直す'), h('p', { class: 'note', text: '番号を押すと、自分の答え・正解・解説が見られるよ。' }), grid);

  const actions = h('div', { class: 'stack' },
    wrongIds.length
      ? h('button', { type: 'button', class: 'btn btn-primary btn-lg', onclick: () => startPractice(wrongIds, { title: `${exam.title} の間違い`, from: resultBack }) }, `間違えた ${wrongIds.length} 問を練習する`)
      : null,
    h('button', { type: 'button', class: 'btn btn-lg', onclick: () => openReview(s.id, 0) }, '1 問目から見直す'),
    h('button', { type: 'button', class: 'btn btn-ghost', onclick: back }, 'もどる'));

  host.replaceChildren(top, scoreBox, fields, cats, list, actions);
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- キー操作（PC）：1〜4 で選ぶ、← → で前・次

document.addEventListener('keydown', (e) => {
  if (!run || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
  if (isTypingTarget(e.target) || overlayOpen() || byId('screen-run').hidden) return;
  if (/^[1-4]$/.test(e.key)) {
    const r = bank.ref(run.qids[run.i]);
    if (!r) return;
    const keys = r.q.table ? r.q.table.rows.map((x) => x.k) : r.q.choices.map((x) => x.k);
    const k = keys[Number(e.key) - 1];
    if (k) { e.preventDefault(); choose(k); }
  } else if (e.key === 'ArrowRight' && run.i < run.qids.length - 1) {
    e.preventDefault(); go(run.i + 1);
  } else if (e.key === 'ArrowLeft' && run.i > 0) {
    e.preventDefault(); go(run.i - 1);
  }
});
