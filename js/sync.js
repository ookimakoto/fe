// @ts-check
// ログインと同期（Supabase）。単語カードと同じプロジェクト・同じアカウント（メールアドレスとパスワード）。
// ログインの保存先は fe-auth に分ける（単語カード・ジョブパスと同じ場所だと、通行証の取り替えがぶつかって片方がログアウトされることがある）。
//
// 同期の順番：問題集（送る or 受け取る）→ 記録を送る → 記録を受け取る
//   問題集：この端末で取り込んで送っていなければ送る。そうでなければ、サーバーの一覧と比べて違う分だけ受け取る
//   記録：送信待ちを 500 行ずつ upsert。受け取りは表ごとに前回の updated_at から 1 分さかのぼって 1,000 行ずつ

import { SUPABASE_URL, SUPABASE_KEY } from '../config.js';
import * as db from './db.js';
import * as bank from './bank.js';
import * as records from './records.js';
import { openDialog } from './ui/dialog.js';

/** @typedef {'off'|'syncing'|'synced'|'paused'|'error'} SyncState */

const st = {
  /** @type {any} */ client: null,
  /** @type {{ id: string, email: string }|null} */ user: null,
  /** @type {SyncState} */ state: 'off',
  error: '',
  progress: '',
  lastAt: localStorage.getItem('fe:lastSync') ?? '',
  /** @type {Promise<void>|null} */ running: null,
  again: false,
  timer: 0,
  hiddenAt: 0,
  /** @type {Set<() => void>} */ listeners: new Set(),
};

/** @param {() => void} fn */
export function subscribe(fn) { st.listeners.add(fn); return () => st.listeners.delete(fn); }
function notify() { for (const fn of st.listeners) fn(); }

/** @param {SyncState} state @param {string} [error] */
function setState(state, error = '') {
  if (st.state === state && st.error === error) return;
  st.state = state;
  st.error = error;
  if (state !== 'syncing') st.progress = '';
  notify();
}
/** @param {string} text */
function setProgress(text) { st.progress = text; notify(); }

export function status() {
  return { state: st.state, error: st.error, progress: st.progress, user: st.user, lastAt: st.lastAt, pending: records.pendingCount() };
}

/** @param {unknown} e */
function explain(e) {
  const any = /** @type {any} */ (e);
  const m = String(any?.message ?? e ?? '');
  const code = String(any?.code ?? '');
  if (code === 'PGRST205' || code === '42P01' || /does not exist|schema cache/i.test(m)) return 'サーバーの表がまだありません（Supabase で SQL を流してね）';
  if (/failed to fetch|networkerror|load failed|network request failed/i.test(m)) return 'サーバーにつながりませんでした';
  if (/jwt|token/i.test(m)) return 'ログインの期限が切れたかも。ログインし直してね';
  return m || '同期できませんでした';
}

function client() {
  if (st.client) return st.client;
  const lib = /** @type {any} */ (window).supabase;
  if (!lib?.createClient) throw new Error('同期の部品（supabase-js）を読み込めませんでした');
  st.client = lib.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { storageKey: 'fe-auth', persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  return st.client;
}

// ---------------------------------------------------------------- 起動・ログイン

export function init() {
  let c;
  try { c = client(); } catch (e) { setState('error', explain(e)); return; }
  c.auth.onAuthStateChange((/** @type {string} */ event, /** @type {any} */ session) => {
    const u = session?.user ? { id: String(session.user.id), email: String(session.user.email ?? '') } : null;
    const changed = (u?.id ?? '') !== (st.user?.id ?? '');
    st.user = u;
    if (!u) { setState('off'); notify(); return; }
    // この中で supabase を await すると止まることがあるので、外に出してから
    if (changed || event === 'SIGNED_IN') window.setTimeout(() => { afterLogin(); }, 0);
    else notify();
  });
  window.addEventListener('online', () => { if (st.user) syncNow(); });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') { st.hiddenAt = Date.now(); return; }
    if (st.user && st.hiddenAt && Date.now() - st.hiddenAt > 15_000) syncNow();
  });
  // 答えたら 2 秒後に送る
  records.subscribe(() => { if (st.user && records.pendingCount()) schedule(); });
}

async function afterLogin() {
  const u = st.user;
  if (!u) return;
  const owner = await db.get('sync:owner');
  if (owner && owner !== u.id) {
    const v = await openDialog({
      title: '別のアカウントでログインしました',
      body: 'この端末の記録は、前にログインしていた別のアカウントのものです。記録を消して切り替える？（問題集は残るよ）',
      actions: [{ label: 'ログアウトする', value: 'no' }, { label: '記録を消して切り替える', value: 'yes', variant: 'danger' }],
    });
    if (v !== 'yes') { await logout(); return; }
    await records.clearAll();
    await db.del('sync:cursors');
  }
  if (owner !== u.id) await db.set('sync:owner', u.id);
  notify();
  syncNow();
}

/** @param {string} email @param {string} password */
export async function login(email, password) {
  const c = client();
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (!error) return;
  const m = String(error.message ?? '');
  if (/invalid login credentials/i.test(m)) throw new Error('メールアドレスかパスワードがちがいます');
  if (/email not confirmed/i.test(m)) throw new Error('メールアドレスの確認がまだです（届いたメールのリンクを開いてね）');
  if (/fetch|network|load failed/i.test(m)) throw new Error('サーバーにつながりませんでした。電波を確かめてね');
  if (/rate|too many/i.test(m)) throw new Error('試しすぎで少し止められています。少し待ってからもう一度');
  throw new Error(m || 'ログインできませんでした');
}

export async function logout() {
  window.clearTimeout(st.timer);
  try { await client().auth.signOut({ scope: 'local' }); } catch { /* 端末のログインは消える */ }
  st.user = null;
  setState('off');
  notify();
}

// ---------------------------------------------------------------- 同期

/** @param {number} [ms] */
export function schedule(ms = 2000) {
  if (!st.user) return;
  window.clearTimeout(st.timer);
  st.timer = window.setTimeout(() => { syncNow(); }, ms);
}

/** @returns {Promise<void>} */
export function syncNow() {
  if (st.running) { st.again = true; return st.running; }
  st.running = (async () => {
    try {
      do { st.again = false; await syncOnce(); } while (st.again);
    } finally {
      st.running = null;
    }
  })();
  return st.running;
}

async function syncOnce() {
  window.clearTimeout(st.timer);
  if (!st.user) { setState('off'); return; }
  if (!navigator.onLine) { setState('paused', 'オフライン（つながったら送るよ）'); return; }
  setState('syncing');
  try {
    await syncBank();
    await pushRecords();
    await pullRecords();
    st.lastAt = new Date().toISOString();
    localStorage.setItem('fe:lastSync', st.lastAt);
    setState('synced');
    notify();
  } catch (e) {
    setState('error', explain(e));
    st.timer = window.setTimeout(() => { syncNow(); }, 60_000);
  }
}

/** @template T @param {T[]} arr @param {number} n @returns {T[][]} */
function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

/** @param {{ error: any }} r */
function check(r) { if (r.error) throw r.error; return r; }

async function syncBank() {
  const meta = bank.meta();
  if (meta?.pendingUpload) { await uploadBank(); return; }
  const c = client();
  const ex = check(await c.from('fe_exams').select('exam_id,rev'));
  const fg = check(await c.from('fe_figures').select('fig_id,rev'));
  const localEx = new Map((meta?.exams ?? []).map((e) => [e.id, e.rev]));
  const localFig = meta?.figs ?? {};
  const needEx = /** @type {any[]} */ (ex.data).filter((r) => localEx.get(r.exam_id) !== r.rev).map((r) => String(r.exam_id));
  const needFig = /** @type {any[]} */ (fg.data).filter((r) => localFig[r.fig_id] !== r.rev).map((r) => String(r.fig_id));
  // サーバーから消えた回・図（ほかの端末で減らして取り込み直したとき）は、この端末からも消す。
  // サーバーが空のとき（まだ誰も送っていない）は、端末の問題集を消さない
  const serverEx = new Set(/** @type {any[]} */ (ex.data).map((r) => String(r.exam_id)));
  const serverFig = new Set(/** @type {any[]} */ (fg.data).map((r) => String(r.fig_id)));
  const removeExamIds = serverEx.size ? [...localEx.keys()].filter((id) => !serverEx.has(id)) : [];
  const removeFigIds = serverEx.size ? Object.keys(localFig).filter((id) => !serverFig.has(id)) : [];
  if (!needEx.length && !needFig.length && !removeExamIds.length && !removeFigIds.length) return;
  const total = needEx.length + needFig.length;
  let done = 0;
  /** @type {import('./bank.js').Exam[]} */
  const exams = [];
  for (const ids of chunk(needEx, 2)) {
    setProgress(`問題集を受け取り中… ${done}/${total}`);
    const r = check(await c.from('fe_exams').select('exam_id,rev,data').in('exam_id', ids));
    for (const row of /** @type {any[]} */ (r.data)) exams.push({ ...row.data, id: row.exam_id, rev: row.rev });
    done += ids.length;
  }
  /** @type {Record<string, import('./bank.js').Figure>} */
  const figures = {};
  for (const ids of chunk(needFig, 6)) {
    setProgress(`問題集を受け取り中… ${done}/${total}`);
    const r = check(await c.from('fe_figures').select('fig_id,rev,mime,w,h,data').in('fig_id', ids));
    for (const row of /** @type {any[]} */ (r.data)) figures[row.fig_id] = { mime: row.mime, w: row.w, h: row.h, rev: row.rev, data: row.data };
    done += ids.length;
  }
  await bank.mergeFromServer({ generated: '', exams, figures, removeExamIds, removeFigIds });
  await db.askPersist();
}

/**
 * 端末の問題集にない回・図を、サーバーから消す（取り込み直しで減ったとき。残すと次の同期でこの端末に戻ってくる）
 * @param {'fe_exams'|'fe_figures'} table @param {'exam_id'|'fig_id'} col @param {Set<string>} keep
 */
async function removeStale(table, col, keep) {
  if (!keep.size) return; // 端末が空のときは、サーバーを消さない
  const c = client();
  const r = check(await c.from(table).select(col));
  const stale = /** @type {any[]} */ (r.data).map((row) => String(row[col])).filter((id) => !keep.has(id));
  for (const ids of chunk(stale, 100)) check(await c.from(table).delete().in(col, ids));
}

async function uploadBank() {
  const c = client();
  const meta = bank.meta();
  const uid = st.user?.id;
  if (!meta || !uid) return;
  const exams = bank.exams();
  const figIds = Object.keys(meta.figs);
  const total = exams.length + figIds.length;
  let done = 0;
  for (const e of exams) {
    setProgress(`問題集をサーバーに送り中… ${done}/${total}`);
    check(await c.from('fe_exams').upsert({ user_id: uid, exam_id: e.id, rev: e.rev, data: e }, { onConflict: 'user_id,exam_id' }));
    done++;
  }
  const figs = await bank.readFigures(figIds);
  /** @type {any[]} */
  let batch = [];
  let size = 0;
  const flush = async () => {
    if (!batch.length) return;
    setProgress(`問題集をサーバーに送り中… ${done}/${total}`);
    check(await c.from('fe_figures').upsert(batch, { onConflict: 'user_id,fig_id' }));
    done += batch.length;
    batch = [];
    size = 0;
  };
  for (const id of figIds) {
    const f = figs[id];
    if (!f) continue;
    batch.push({ user_id: uid, fig_id: id, rev: f.rev, mime: f.mime, w: f.w, h: f.h, data: f.data });
    size += f.data.length;
    if (size > 800_000) await flush();
  }
  await flush();
  await removeStale('fe_exams', 'exam_id', new Set(exams.map((e) => e.id)));
  await removeStale('fe_figures', 'fig_id', new Set(figIds));
  await bank.markUploaded();
}

async function pushRecords() {
  const uid = st.user?.id;
  if (!uid) return;
  const { items, rows } = records.outboxSnapshot();
  if (!items.length) return;
  const c = client();
  for (const part of chunk(rows.fe_attempts, 500)) {
    check(await c.from('fe_attempts').upsert(part.map((a) => ({
      id: a.id, user_id: uid, qid: a.qid, choice: a.choice, correct: a.correct, mode: a.mode,
      session_id: a.session_id, answered_at: a.answered_at, deleted_at: a.deleted_at,
    })), { onConflict: 'id' }));
  }
  for (const part of chunk(rows.fe_sessions, 200)) {
    check(await c.from('fe_sessions').upsert(part.map((s) => ({
      id: s.id, user_id: uid, exam_id: s.exam_id, started_at: s.started_at, finished_at: s.finished_at, score: s.score,
      correct: s.correct, total: s.total, timed_out: s.timed_out, answers: s.answers, deleted_at: s.deleted_at,
    })), { onConflict: 'id' }));
  }
  for (const part of chunk(rows.fe_flags, 500)) {
    check(await c.from('fe_flags').upsert(part.map((f) => ({ user_id: uid, qid: f.qid, flagged: f.flagged })), { onConflict: 'user_id,qid' }));
  }
  await records.markSent(items);
}

/** Postgres の時刻（小数 6 桁）を、どのブラウザでも読める形に @param {string} iso */
const ms = (iso) => Date.parse(iso.replace(/(\.\d{3})\d+/, '$1'));

const PULL = /** @type {const} */ ([
  ['fe_attempts', 'id,qid,choice,correct,mode,session_id,answered_at,deleted_at,updated_at', 'id'],
  ['fe_sessions', 'id,exam_id,started_at,finished_at,score,correct,total,timed_out,answers,deleted_at,updated_at', 'id'],
  ['fe_flags', 'qid,flagged,updated_at', 'qid'],
]);

async function pullRecords() {
  const c = client();
  /** @type {Record<string, string>} */
  const cursors = (await db.get('sync:cursors')) ?? {};
  for (const [table, cols, key] of PULL) {
    const cur = cursors[table];
    const since = cur ? new Date(ms(cur) - 60_000).toISOString() : '1970-01-01T00:00:00Z';
    let max = cur ?? '';
    for (let page = 0; page < 100; page++) {
      const r = check(await c.from(table).select(cols).gte('updated_at', since)
        .order('updated_at', { ascending: true }).order(key, { ascending: true })
        .range(page * 1000, page * 1000 + 999));
      const data = /** @type {any[]} */ (r.data);
      await records.applyRemote(table, data);
      for (const row of data) if (!max || ms(row.updated_at) > ms(max)) max = row.updated_at;
      if (data.length < 1000) break;
    }
    if (max) cursors[table] = max;
  }
  await db.set('sync:cursors', cursors);
}
