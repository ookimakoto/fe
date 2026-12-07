// @ts-check
// 問題集：取り込み・チェック・端末への保存・一覧・範囲の絞り込み。
// 問題集のファイルは tools/2026-12-06_build-bank.py が mydata/fe/ に作る。
// 問題文は IPA の著作物（出典を書けば勉強に使ってよい・著作権は放棄していない）なので、このアプリのコードには入れない。
// 端末（IndexedDB）と自分しか読めない Supabase の行にだけ置く。

import * as db from './db.js';

/** @typedef {{ type: 'p', text: string } | { type: 'pre', text: string } | { type: 'table', rows: string[][] } | { type: 'fig', id: string }} Block */
/**
 * @typedef {Object} Question
 * @property {string} id
 * @property {number} no
 * @property {string} stem         問題の最初の段落（「問N」に続けて出す）
 * @property {Block[]} body        そのあとの段落・表・図・プログラム
 * @property {{ k: string, t: string, fig?: string }[]} choices   fig：選択肢が 1 つずつ図のとき（ボタンの中に出す）
 * @property {{ head: string[], rows: { k: string, cells: string[] }[] }|null} table   選択肢が表のとき
 * @property {string|null} [choiceFig]   選択肢が図のとき（ボタンは記号だけ）
 * @property {string} answer
 * @property {string} cat
 * @property {string} explanation
 */
/**
 * @typedef {Object} Exam
 * @property {string} id        修了試験は t20260726、科目A公開問題は k2026
 * @property {string} title
 * @property {string} rev
 * @property {'tokurei'|'koukai'} kind
 * @property {number} minutes   本番形式の時間（修了試験は 60 問・90 分、公開問題は 20 問なので 30 分）
 * @property {string} source    出典（問題の下に「出典：… 問N」と出す）
 * @property {Question[]} questions
 */
/** @typedef {{ mime: string, w: number, h: number, rev: string, data: string }} Figure */
/**
 * @typedef {Object} BankMeta
 * @property {string} generated
 * @property {{ id: string, rev: string }[]} exams
 * @property {Record<string, string>} figs  図の id → 印
 * @property {Record<string, [number, number]>} [dims]  図の id → [幅, 高さ]（図を出す前に場所を空けておき、読み込んだときに文がずれないように）
 * @property {boolean} pendingUpload  この端末で取り込んで、まだサーバーに送っていない
 * @property {string} updatedAt
 */
/** @typedef {{ exam: Exam, q: Question, order: number }} QRef */

/** 分野（シラバスの大分類・中分類をもとに、勉強しやすい 11 に分けた。名前は 390px の幅の成績の棒に入る長さにした） */
export const CATEGORIES = /** @type {Record<string, string>} */ ({
  kiso: '基礎理論', algo: 'アルゴリズム', comp: 'コンピュータ', db: 'データベース', nw: 'ネットワーク', sec: 'セキュリティ',
  dev: '開発技術', pm: 'プロジェクト管理', sm: 'サービス管理・監査', st: '経営・システム戦略', law: '企業活動・法務',
});
/** 系（分野の大きなまとまり） */
export const FIELDS = /** @type {Record<string, { label: string, cats: string[] }>} */ ({
  t: { label: 'テクノロジ系', cats: ['kiso', 'algo', 'comp', 'db', 'nw', 'sec', 'dev'] },
  m: { label: 'マネジメント系', cats: ['pm', 'sm'] },
  s: { label: 'ストラテジ系', cats: ['st', 'law'] },
});
/** @param {string} cat */
export function fieldOf(cat) { return Object.keys(FIELDS).find((k) => FIELDS[k].cats.includes(cat)) ?? 't'; }
/** 本番形式の時間（ミリ秒） @param {Exam|null|undefined} e */
export function examMs(e) { return (e?.minutes ?? 90) * 60 * 1000; }
export const KANA = ['ア', 'イ', 'ウ', 'エ'];

const st = {
  /** @type {BankMeta|null} */ meta: null,
  /** @type {Exam[]} */ exams: [],
  /** @type {Map<string, QRef>} */ index: new Map(),
  /** @type {QRef[]} */ all: [],
  /** @type {Map<string, string>} */ figCache: new Map(),
  /** @type {Set<() => void>} */ listeners: new Set(),
};

/** @param {() => void} fn */
export function subscribe(fn) { st.listeners.add(fn); return () => st.listeners.delete(fn); }
function notify() { for (const fn of st.listeners) fn(); }

/** 端末に保存した問題集を読む（起動時） */
export async function load() {
  const meta = /** @type {BankMeta|undefined} */ (await db.get('bank:meta'));
  if (!meta?.exams?.length) { setExams(null, []); return; }
  const exams = /** @type {(Exam|undefined)[]} */ (await db.getMany(meta.exams.map((e) => `exam:${e.id}`)));
  await fillDims(meta);
  setExams(meta, exams.filter((e) => !!e).map((e) => /** @type {Exam} */ (e)));
}

/**
 * 図の大きさ（dims）が meta にない図があれば、図を読んで足し、meta を保存し直す。
 * 0.1.1 までに取り込んだ端末は dims を持っていないので、最初の 1 回だけ図をぜんぶ読む
 * @param {BankMeta} meta
 */
async function fillDims(meta) {
  const missing = Object.keys(meta.figs ?? {}).filter((id) => !meta.dims?.[id]);
  if (!missing.length) return;
  const figs = /** @type {(Figure|undefined)[]} */ (await db.getMany(missing.map((id) => `fig:${id}`)));
  const dims = { ...meta.dims };
  missing.forEach((id, i) => { const f = figs[i]; if (f && f.w > 0 && f.h > 0) dims[id] = [f.w, f.h]; });
  meta.dims = dims;
  try { await db.set('bank:meta', meta); } catch { /* 保存できなくても、この起動の間は使える */ }
}

/** 図の大きさ [幅, 高さ]（わからなければ null） @param {string} id */
export function figureSize(id) { return st.meta?.dims?.[id] ?? null; }

/** @param {Record<string, Figure>} figures @returns {Record<string, [number, number]>} */
function dimsOf(figures) {
  /** @type {Record<string, [number, number]>} */
  const out = {};
  for (const [id, f] of Object.entries(figures)) if (f.w > 0 && f.h > 0) out[id] = [f.w, f.h];
  return out;
}

/** @param {BankMeta|null} meta @param {Exam[]} exams */
function setExams(meta, exams) {
  st.meta = meta;
  st.exams = exams;
  st.index = new Map();
  st.all = [];
  let order = 0;
  for (const exam of exams) {
    for (const q of exam.questions) {
      const ref = { exam, q, order: order++ };
      st.index.set(q.id, ref);
      st.all.push(ref);
    }
  }
  notify();
}

export function meta() { return st.meta; }
export function exams() { return st.exams; }
export function hasBank() { return st.all.length > 0; }
export function allQuestions() { return st.all; }
/** @param {string} qid */
export function ref(qid) { return st.index.get(qid) ?? null; }
/** @param {string} id */
export function exam(id) { return st.exams.find((e) => e.id === id) ?? null; }
/** @param {Exam} e */
export function examQuestions(e) { return e.questions; }
export function totalQuestions() { return st.all.length; }
export function explainedCount() { return st.all.filter((r) => r.q.explanation).length; }

/** 図を data: URL で（表示用。いちど読んだら覚えておく） @param {string} id @returns {Promise<string|null>} */
export async function figureUrl(id) {
  const hit = st.figCache.get(id);
  if (hit) return hit;
  const f = /** @type {Figure|undefined} */ (await db.get(`fig:${id}`));
  if (!f) return null;
  const url = `data:${f.mime};base64,${f.data}`;
  st.figCache.set(id, url);
  return url;
}

// ---------------------------------------------------------------- 取り込み

// 長さはサーバーの表（replica/2026-12-06_schema.sql）の決まりに合わせる：回と問題は 40 字まで、図は 60 字まで。
// ちがうと、取り込みは通るのに、サーバーに送るところで止まる
const ID_RE = /^[a-z0-9-]{1,40}$/;
const FIG_ID_RE = /^[a-z0-9-]{1,60}$/;

/**
 * 問題集のファイルの中身を確かめる
 * @param {any} json
 * @returns {{ ok: true, exams: Exam[], figures: Record<string, Figure>, generated: string, questions: number } | { ok: false, error: string }}
 */
export function validate(json) {
  if (!json || typeof json !== 'object') return { ok: false, error: 'JSON の形ではありません' };
  if (json.format !== 'fe-bank') return { ok: false, error: 'このアプリの問題集のファイルではありません（format が fe-bank ではない）' };
  if (json.version !== 1) return { ok: false, error: `この版の問題集（version ${json.version}）は読めません。アプリを新しくしてください` };
  if (!Array.isArray(json.exams) || !json.exams.length) return { ok: false, error: '問題が 1 回分も入っていません' };
  const figures = json.figures && typeof json.figures === 'object' ? json.figures : {};
  let questions = 0;
  for (const e of json.exams) {
    if (!ID_RE.test(String(e?.id)) || !Array.isArray(e.questions)) return { ok: false, error: `回の形が正しくありません（${String(e?.id)}）` };
    for (const q of e.questions) {
      questions++;
      if (!ID_RE.test(String(q?.id))) return { ok: false, error: `問題の id が正しくありません（${String(q?.id)}）` };
      if (!KANA.includes(q.answer)) return { ok: false, error: `${q.id} の正解が読めません` };
      const n = q.table ? q.table.rows.length : (q.choices ?? []).length;
      if (n < 2) return { ok: false, error: `${q.id} の選択肢が足りません` };
      for (const b of q.body ?? []) {
        if (b.type === 'fig' && !figures[b.id]) return { ok: false, error: `${q.id} の図（${b.id}）がファイルにありません` };
      }
      if (q.choiceFig && !figures[q.choiceFig]) return { ok: false, error: `${q.id} の選択肢の図（${q.choiceFig}）がファイルにありません` };
      for (const c of q.choices ?? []) if (c.fig && !figures[c.fig]) return { ok: false, error: `${q.id} の選択肢 ${c.k} の図がファイルにありません` };
    }
  }
  for (const [id, f] of Object.entries(figures)) {
    const fig = /** @type {any} */ (f);
    if (!FIG_ID_RE.test(id) || typeof fig?.data !== 'string' || !/^image\/(png|jpeg|webp)$/.test(fig.mime)) return { ok: false, error: `図（${id}）の形が正しくありません` };
  }
  if (!questions) return { ok: false, error: '問題が入っていません' };
  return { ok: true, exams: json.exams, figures, generated: String(json.generated ?? ''), questions };
}

/**
 * 確かめた問題集を端末に保存して、読み直す。今ある問題集は置き換える（記録は問題の id でつながるので残る）
 * @param {{ exams: Exam[], figures: Record<string, Figure>, generated: string }} v
 * @param {{ fromServer?: boolean }} [opts]
 */
export async function save(v, opts = {}) {
  // 印（rev）がないファイルでも、中身から作る（サーバーとの比べっこに使う）
  for (const e of v.exams) if (!e.rev) e.rev = `h${hash(JSON.stringify(e))}`;
  for (const f of Object.values(v.figures)) if (!f.rev) f.rev = `h${hash(f.data)}`;
  const oldKeys = [...await db.keys('exam:'), ...await db.keys('fig:')];
  /** @type {[string, any][]} */
  const entries = [];
  for (const e of v.exams) entries.push([`exam:${e.id}`, e]);
  for (const [id, f] of Object.entries(v.figures)) entries.push([`fig:${id}`, f]);
  const keep = new Set(entries.map(([k]) => k));
  /** @type {BankMeta} */
  const meta = {
    generated: v.generated,
    exams: v.exams.map((e) => ({ id: e.id, rev: e.rev ?? '' })),
    figs: Object.fromEntries(Object.entries(v.figures).map(([id, f]) => [id, f.rev ?? ''])),
    dims: dimsOf(v.figures),
    pendingUpload: !opts.fromServer,
    updatedAt: new Date().toISOString(),
  };
  entries.push(['bank:meta', meta]);
  await db.setMany(entries, oldKeys.filter((k) => !keep.has(k)));
  st.figCache.clear();
  setExams(meta, v.exams);
}

/** サーバーに送り終えた印 */
export async function markUploaded() {
  if (!st.meta) return;
  st.meta = { ...st.meta, pendingUpload: false };
  await db.set('bank:meta', st.meta);
}

/**
 * サーバーから受け取った回・図を足す・入れ替える・消す（sync.js から）
 * @param {{ generated: string, exams: Exam[], figures: Record<string, Figure>, removeExamIds?: string[], removeFigIds?: string[] }} v
 */
export async function mergeFromServer(v) {
  const cur = st.meta ?? { generated: '', exams: [], figs: {}, dims: {}, pendingUpload: false, updatedAt: '' };
  /** @type {[string, any][]} */
  const entries = [];
  const examRevs = new Map(cur.exams.map((e) => [e.id, e.rev]));
  for (const e of v.exams) { entries.push([`exam:${e.id}`, e]); examRevs.set(e.id, e.rev); }
  for (const id of v.removeExamIds ?? []) examRevs.delete(id);
  const figs = { ...cur.figs };
  const dims = { ...cur.dims, ...dimsOf(v.figures) };
  for (const [id, f] of Object.entries(v.figures)) { entries.push([`fig:${id}`, f]); figs[id] = f.rev; }
  for (const id of v.removeFigIds ?? []) { delete figs[id]; delete dims[id]; }
  // 回の並びは、新しい回が先（id の大きい順）
  const order = [...examRevs.keys()].sort((a, b) => b.localeCompare(a));
  /** @type {BankMeta} */
  const meta = {
    generated: v.generated || cur.generated,
    exams: order.map((id) => ({ id, rev: examRevs.get(id) ?? '' })),
    figs, dims, pendingUpload: false, updatedAt: new Date().toISOString(),
  };
  entries.push(['bank:meta', meta]);
  await db.setMany(entries, [
    ...(v.removeExamIds ?? []).map((id) => `exam:${id}`),
    ...(v.removeFigIds ?? []).map((id) => `fig:${id}`),
  ]);
  for (const id of [...Object.keys(v.figures), ...(v.removeFigIds ?? [])]) st.figCache.delete(id);
  await load();
}

/** サーバーへ送る用に、端末の図を読む @param {string[]} ids @returns {Promise<Record<string, Figure>>} */
export async function readFigures(ids) {
  const vals = await db.getMany(ids.map((id) => `fig:${id}`));
  /** @type {Record<string, Figure>} */
  const out = {};
  ids.forEach((id, i) => { if (vals[i]) out[id] = vals[i]; });
  return out;
}

// ---------------------------------------------------------------- 範囲を選ぶ

/**
 * @typedef {Object} Filter
 * @property {string} exam    'all' か 回の id
 * @property {string} field   'all' か 系（t・m・s）
 * @property {string} cat     'all' か 分野
 * @property {'all'|'new'|'wrong'|'flag'} target
 * @property {'order'|'shuffle'} order
 * @property {number} limit   0 = すべて
 */

/**
 * @param {Filter} f
 * @param {{ lastResult: (qid: string) => boolean|null, isFlagged: (qid: string) => boolean }} rec
 * @returns {string[]}
 */
export function select(f, rec) {
  let list = st.all.filter((r) =>
    (f.exam === 'all' || r.exam.id === f.exam) &&
    (f.field === 'all' || fieldOf(r.q.cat) === f.field) &&
    (f.cat === 'all' || r.q.cat === f.cat));
  if (f.target === 'new') list = list.filter((r) => rec.lastResult(r.q.id) === null);
  if (f.target === 'wrong') list = list.filter((r) => rec.lastResult(r.q.id) === false);
  if (f.target === 'flag') list = list.filter((r) => rec.isFlagged(r.q.id));
  let ids = list.map((r) => r.q.id);
  if (f.order === 'shuffle') ids = shuffle(ids);
  if (f.limit > 0) ids = ids.slice(0, f.limit);
  return ids;
}

/** 文字列の短い印（FNV-1a 32bit × 2） @param {string} s */
function hash(s) {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/** @template T @param {T[]} arr @returns {T[]} */
export function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
