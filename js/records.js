// @ts-check
// 記録：答え（attempts）・本番形式の結果（sessions）・見直し印（flags）と、サーバーへの送信待ち（outbox）。
// 答えと結果は「足していくだけ」。端末で作った UUID を id にするので、2 回送っても 1 件になる。
// 問題ごとの「直近の正誤」「解いた回数」は、答えの記録から計算する。

import * as db from './db.js';

/**
 * @typedef {Object} Attempt
 * @property {string} id
 * @property {string} qid
 * @property {string|null} choice   null = 本番形式で答えなかった
 * @property {boolean} correct
 * @property {'practice'|'exam'} mode
 * @property {string|null} session_id
 * @property {string} answered_at
 * @property {string|null} deleted_at
 */
/**
 * @typedef {Object} Session
 * @property {string} id
 * @property {string} exam_id
 * @property {string} started_at
 * @property {string} finished_at
 * @property {number} score
 * @property {number} correct
 * @property {number} total
 * @property {boolean} timed_out
 * @property {Record<string, string>} answers
 * @property {string|null} deleted_at
 */
/** @typedef {{ qid: string, flagged: boolean, at: string }} Flag */
/** @typedef {'fe_attempts'|'fe_sessions'|'fe_flags'} Table */
/** @typedef {{ table: Table, key: string, seq: number }} OutItem */
/** @typedef {{ n: number, ok: number, last: boolean|null, lastAt: string }} QStat */

const st = {
  /** @type {Attempt[]} */ attempts: [],
  /** @type {Session[]} */ sessions: [],
  /** @type {Record<string, Flag>} */ flags: {},
  /** @type {OutItem[]} */ outbox: [],
  seq: 0,
  /** @type {Map<string, QStat>|null} */ byQ: null,
  /** @type {Set<() => void>} */ listeners: new Set(),
};

/** @param {() => void} fn */
export function subscribe(fn) { st.listeners.add(fn); return () => st.listeners.delete(fn); }
function notify() { for (const fn of st.listeners) fn(); }

export async function load() {
  const [a, s, f, o] = await db.getMany(['rec:attempts', 'rec:sessions', 'rec:flags', 'rec:outbox']);
  st.attempts = Array.isArray(a) ? a : [];
  st.sessions = Array.isArray(s) ? s : [];
  st.flags = f && typeof f === 'object' ? f : {};
  st.outbox = Array.isArray(o) ? o : [];
  st.seq = st.outbox.reduce((m, x) => Math.max(m, x.seq), 0);
  st.byQ = null;
  notify();
}

/** @param {('attempts'|'sessions'|'flags'|'outbox')[]} parts */
async function persist(parts) {
  /** @type {[string, any][]} */
  const entries = [];
  if (parts.includes('attempts')) entries.push(['rec:attempts', st.attempts]);
  if (parts.includes('sessions')) entries.push(['rec:sessions', st.sessions]);
  if (parts.includes('flags')) entries.push(['rec:flags', st.flags]);
  if (parts.includes('outbox')) entries.push(['rec:outbox', st.outbox]);
  await db.setMany(entries);
}

/** @param {Table} table @param {string} key */
function queue(table, key) {
  st.outbox = st.outbox.filter((x) => !(x.table === table && x.key === key));
  st.outbox.push({ table, key, seq: ++st.seq });
}

function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const x = [...b].map((v) => v.toString(16).padStart(2, '0')).join('');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}
export { uuid };

// ---------------------------------------------------------------- 書く

/**
 * 答えを記録する
 * @param {{ qid: string, choice: string|null, correct: boolean, mode: 'practice'|'exam', sessionId?: string|null, at?: string }[]} list
 */
export async function addAttempts(list) {
  const now = new Date().toISOString();
  /** @type {Attempt[]} */
  const rows = list.map((x) => ({
    id: uuid(), qid: x.qid, choice: x.choice, correct: x.correct, mode: x.mode,
    session_id: x.sessionId ?? null, answered_at: x.at ?? now, deleted_at: null,
  }));
  st.attempts.push(...rows);
  for (const r of rows) queue('fe_attempts', r.id);
  st.byQ = null;
  await persist(['attempts', 'outbox']);
  notify();
  return rows;
}

/** 本番形式の結果を記録する @param {Omit<Session, 'deleted_at'>} s */
export async function addSession(s) {
  const row = { ...s, deleted_at: null };
  st.sessions.push(row);
  queue('fe_sessions', row.id);
  await persist(['sessions', 'outbox']);
  notify();
  return row;
}

/** 見直し印を付ける・外す @param {string} qid @returns {Promise<boolean>} 付いたら true */
export async function toggleFlag(qid) {
  const next = !isFlagged(qid);
  st.flags[qid] = { qid, flagged: next, at: new Date().toISOString() };
  queue('fe_flags', qid);
  await persist(['flags', 'outbox']);
  notify();
  return next;
}

// ---------------------------------------------------------------- 読む

function byQ() {
  if (st.byQ) return st.byQ;
  /** @type {Map<string, QStat>} */
  const m = new Map();
  const list = st.attempts.filter((a) => !a.deleted_at && a.choice)
    .sort((x, y) => (x.answered_at < y.answered_at ? -1 : x.answered_at > y.answered_at ? 1 : 0));
  for (const a of list) {
    let s = m.get(a.qid);
    if (!s) { s = { n: 0, ok: 0, last: null, lastAt: '' }; m.set(a.qid, s); }
    s.n++;
    if (a.correct) s.ok++;
    s.last = a.correct;
    s.lastAt = a.answered_at;
  }
  st.byQ = m;
  return m;
}

/** @param {string} qid @returns {QStat|null} */
export function qstat(qid) { return byQ().get(qid) ?? null; }
/** 直近の正誤（まだ解いていなければ null） @param {string} qid */
export function lastResult(qid) { return byQ().get(qid)?.last ?? null; }
/** @param {string} qid */
export function isFlagged(qid) { return !!st.flags[qid]?.flagged; }
export function flaggedIds() { return Object.values(st.flags).filter((f) => f.flagged).map((f) => f.qid); }

/** 新しい順 */
export function sessions() {
  return st.sessions.filter((s) => !s.deleted_at).sort((a, b) => b.finished_at.localeCompare(a.finished_at));
}
/** @param {string} id */
export function session(id) { return st.sessions.find((s) => s.id === id) ?? null; }
/** @param {string} examId */
export function sessionsOf(examId) { return sessions().filter((s) => s.exam_id === examId); }

/** 今日（端末の日付）答えた数と正解数 */
export function today() {
  const d = new Date();
  const start = new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
  let n = 0; let ok = 0;
  for (const a of st.attempts) {
    if (a.deleted_at || !a.choice || a.answered_at < start) continue;
    n++; if (a.correct) ok++;
  }
  return { n, ok };
}

export function attemptCount() { return st.attempts.filter((a) => !a.deleted_at && a.choice).length; }

// ---------------------------------------------------------------- 同期（sync.js から）

export function pendingCount() { return st.outbox.length; }

/** 送る行をまとめる */
export function outboxSnapshot() {
  const items = st.outbox.slice();
  const attempts = new Map(st.attempts.map((a) => [a.id, a]));
  const sessionsById = new Map(st.sessions.map((s) => [s.id, s]));
  /** @type {{ fe_attempts: Attempt[], fe_sessions: Session[], fe_flags: Flag[] }} */
  const rows = { fe_attempts: [], fe_sessions: [], fe_flags: [] };
  for (const it of items) {
    if (it.table === 'fe_attempts') { const r = attempts.get(it.key); if (r) rows.fe_attempts.push(r); }
    if (it.table === 'fe_sessions') { const r = sessionsById.get(it.key); if (r) rows.fe_sessions.push(r); }
    if (it.table === 'fe_flags') { const r = st.flags[it.key]; if (r) rows.fe_flags.push(r); }
  }
  return { items, rows };
}

/** 送り終えた分を送信待ちから外す（送っている間に変わったものは残る） @param {OutItem[]} items */
export async function markSent(items) {
  const sent = new Set(items.map((i) => i.seq));
  st.outbox = st.outbox.filter((i) => !sent.has(i.seq));
  await persist(['outbox']);
  notify();
}

/**
 * サーバーから受け取った行を入れる
 * @param {Table} table
 * @param {any[]} rows
 */
export async function applyRemote(table, rows) {
  if (!rows.length) return;
  if (table === 'fe_attempts') {
    const idx = new Map(st.attempts.map((a, i) => [a.id, i]));
    for (const r of rows) {
      /** @type {Attempt} */
      const row = { id: r.id, qid: r.qid, choice: r.choice, correct: !!r.correct, mode: r.mode, session_id: r.session_id ?? null, answered_at: r.answered_at, deleted_at: r.deleted_at ?? null };
      const i = idx.get(r.id);
      if (i === undefined) { idx.set(r.id, st.attempts.length); st.attempts.push(row); } else st.attempts[i] = row;
    }
    st.byQ = null;
    await persist(['attempts']);
  } else if (table === 'fe_sessions') {
    const idx = new Map(st.sessions.map((s, i) => [s.id, i]));
    for (const r of rows) {
      /** @type {Session} */
      const row = {
        id: r.id, exam_id: r.exam_id, started_at: r.started_at, finished_at: r.finished_at, score: Number(r.score),
        correct: r.correct, total: r.total, timed_out: !!r.timed_out, answers: r.answers ?? {}, deleted_at: r.deleted_at ?? null,
      };
      const i = idx.get(r.id);
      if (i === undefined) { idx.set(r.id, st.sessions.length); st.sessions.push(row); } else st.sessions[i] = row;
    }
    await persist(['sessions']);
  } else {
    // 見直し印：この端末でまだ送っていない変更があれば、そちらを残す
    const waiting = new Set(st.outbox.filter((x) => x.table === 'fe_flags').map((x) => x.key));
    for (const r of rows) {
      if (waiting.has(r.qid)) continue;
      st.flags[r.qid] = { qid: r.qid, flagged: !!r.flagged, at: r.updated_at ?? new Date().toISOString() };
    }
    await persist(['flags']);
  }
  notify();
}

/** この端末の記録を全部消す（別のアカウントに切り替えるとき） */
export async function clearAll() {
  st.attempts = []; st.sessions = []; st.flags = {}; st.outbox = []; st.byQ = null;
  await persist(['attempts', 'sessions', 'flags', 'outbox']);
  notify();
}
