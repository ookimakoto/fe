// @ts-check
// データ（S06）：ログイン・同期、問題集の取り込み、設定、このアプリについて

import { h, byId, ago } from './dom.js';
import { openDialog } from './dialog.js';
import { toast } from './toast.js';
import * as nav from './nav.js';
import * as bank from '../bank.js';
import * as db from '../db.js';
import * as sync from '../sync.js';
import { APP_VERSION, DEFAULT_EXAM_DATE } from '../version.js';

/** @param {unknown} e */
const msg = (e) => (e instanceof Error ? e.message : String(e));

export function renderData() {
  byId('screen-data').replaceChildren(
    h('h2', { class: 'h2' }, 'データ'),
    accountPanel(), bankPanel(), settingsPanel(), aboutPanel());
}

function accountPanel() {
  const s = sync.status();
  if (!s.user) {
    const email = /** @type {HTMLInputElement} */ (h('input', { class: 'input', type: 'email', id: 'login-email', autocomplete: 'username', inputmode: 'email', required: true }));
    const pass = /** @type {HTMLInputElement} */ (h('input', { class: 'input', type: 'password', id: 'login-pass', autocomplete: 'current-password', required: true }));
    const err = h('p', { class: 'note', role: 'alert' });
    const btn = /** @type {HTMLButtonElement} */ (h('button', { type: 'submit', class: 'btn btn-primary' }, 'ログイン'));
    const form = h('form', {
      class: 'stack',
      onsubmit: async (/** @type {Event} */ e) => {
        e.preventDefault();
        err.textContent = '';
        btn.disabled = true;
        btn.setAttribute('aria-busy', 'true');
        try {
          await sync.login(email.value.trim(), pass.value);
          toast('ログインしたよ');
        } catch (x) {
          err.textContent = msg(x);
        } finally {
          btn.disabled = false;
          btn.removeAttribute('aria-busy');
        }
      },
    },
    h('div', { class: 'field' }, h('label', { for: 'login-email' }, 'メールアドレス'), email),
    h('div', { class: 'field' }, h('label', { for: 'login-pass' }, 'パスワード'), pass),
    err, btn);
    return h('section', { class: 'panel panel-accent' },
      h('h2', {}, 'ログイン'),
      h('p', { class: 'note', text: '単語カードと同じメールアドレスとパスワードで入れるよ。ログインすると、問題集と記録がスマホと PC でそろう。ログインしなくても、この端末だけで使える。' }),
      form);
  }
  const label = { off: 'ログインしていない', syncing: '同期中…', synced: '同期済み', paused: 'オフライン', error: '同期エラー' }[s.state];
  return h('section', { class: 'panel' },
    h('h2', {}, 'ログインと同期'),
    h('p', { class: 'muted' }, `${s.user.email} でログイン中`),
    h('p', {}, h('b', {}, label), s.progress ? `　${s.progress}` : '', s.error ? h('span', { class: 'note' }, `（${s.error}）`) : ''),
    h('p', { class: 'note' }, `最後の同期：${s.lastAt ? ago(s.lastAt) : 'まだ'}・送信待ち ${s.pending} 件`),
    h('div', { class: 'btn-row' },
      h('button', { type: 'button', class: 'btn btn-primary', onclick: () => { sync.syncNow(); } }, 'いま同期する'),
      h('button', {
        type: 'button', class: 'btn',
        onclick: async () => {
          const pending = sync.status().pending;
          const v = await openDialog({
            title: 'ログアウトする？',
            body: pending ? `まだ送っていない記録が ${pending} 件あるよ。ログアウトしても端末には残り、次にログインしたときに送るよ。` : 'この端末のログインだけ外すよ（記録と問題集は端末に残る）。',
            actions: [{ label: 'やめる', value: 'no', autofocus: true }, { label: 'ログアウト', value: 'yes', variant: 'danger' }],
          });
          if (v === 'yes') { await sync.logout(); toast('ログアウトしたよ'); }
        },
      }, 'ログアウト')));
}

function bankPanel() {
  const m = bank.meta();
  const s = sync.status();
  const file = /** @type {HTMLInputElement} */ (h('input', { type: 'file', accept: '.json,application/json', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', onchange: () => onFile(file) }));
  const pick = h('button', { type: 'button', class: `btn${m ? '' : ' btn-primary'}`, onclick: () => file.click() }, m ? '問題集を取り込み直す' : '問題集のファイルを選ぶ');
  const info = m
    ? h('div', { class: 'stack' },
      h('p', {}, h('b', {}, `${bank.exams().length} 回・${bank.totalQuestions()} 問`), `（解説つき ${bank.explainedCount()} 問）`),
      h('p', { class: 'note' }, `問題集を作った日時：${m.generated ? new Date(m.generated).toLocaleString('ja-JP') : '不明'}`),
      m.pendingUpload
        ? h('p', { class: 'row' }, h('span', { class: 'badge badge-warn' }, 'サーバーに送る前'),
          s.user ? h('button', { type: 'button', class: 'btn btn-sm', onclick: () => { sync.syncNow(); } }, 'いま送る') : h('span', { class: 'note' }, 'ログインすると送るよ'))
        : h('p', { class: 'note' }, s.user ? 'サーバーと同じ問題集が入っているよ。' : 'この端末に入っているよ。'))
    : h('p', { class: 'muted' }, 'まだ入っていないよ。');
  return h('section', { class: 'panel' },
    h('h2', {}, '問題集'),
    info,
    h('div', { class: 'row' }, pick, file),
    h('p', { class: 'note', text: '問題集のファイルは PC の作業場の mydata/fe/2026-12-06_fe-bank.json。PC で取り込んでログインするとサーバーに送られ、スマホはログインすると自動で届くよ。' }));
}

/** @param {HTMLInputElement} input */
async function onFile(input) {
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  if (f.size > 30 * 1024 * 1024) { toast('ファイルが大きすぎます（30MB まで）', { tone: 'danger' }); return; }
  /** @type {any} */
  let json;
  try { json = JSON.parse(await f.text()); } catch { toast('JSON として読めませんでした', { tone: 'danger' }); return; }
  const v = bank.validate(json);
  if (!v.ok) { toast(v.error, { tone: 'danger', ms: 7000 }); return; }
  const had = bank.hasBank();
  const ans = await openDialog({
    title: '問題集を取り込む？',
    body: `${v.exams.length} 回・${v.questions} 問。${had ? '今の問題集と入れ替えるよ。ログインしていれば、サーバーとほかの端末の問題集も入れ替わる（このファイルにない回は消える。答えの記録はそのまま残る）。' : ''}`,
    actions: [{ label: 'やめる', value: 'no' }, { label: '取り込む', value: 'yes', variant: 'primary', autofocus: true }],
  });
  if (ans !== 'yes') return;
  try {
    await bank.save(v);
  } catch (e) {
    toast(`保存できませんでした：${msg(e)}`, { tone: 'danger', ms: 7000 });
    return;
  }
  toast(`取り込んだよ：${v.questions} 問`);
  db.askPersist();
  if (sync.status().user) sync.syncNow();
  nav.refresh();
}

function settingsPanel() {
  const date = /** @type {HTMLInputElement} */ (h('input', {
    class: 'input', type: 'date', id: 'set-exam-date', value: localStorage.getItem('fe:examDate') || DEFAULT_EXAM_DATE,
    onchange: () => {
      if (date.value) localStorage.setItem('fe:examDate', date.value); else localStorage.removeItem('fe:examDate');
      window.dispatchEvent(new Event('fe:settings'));
    },
  }));
  const font = localStorage.getItem('fe:font') === 'large' ? 'large' : 'normal';
  /** @param {'normal'|'large'} v @param {string} label */
  const chip = (v, label) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': String(font === v),
    onclick: () => {
      if (v === 'large') localStorage.setItem('fe:font', 'large'); else localStorage.removeItem('fe:font');
      window.dispatchEvent(new Event('fe:settings'));
      renderData();
    },
  }, label);
  return h('section', { class: 'panel' },
    h('h2', {}, '設定'),
    h('div', { class: 'field' }, h('label', { for: 'set-exam-date' }, '試験の日（上に「あと n 日」を出す）'), date),
    h('div', { class: 'field' }, h('span', { class: 'label', id: 'set-font' }, '問題の文字の大きさ'),
      h('div', { class: 'chips', role: 'group', 'aria-labelledby': 'set-font' }, chip('normal', 'ふつう'), chip('large', '大きい'))));
}

function aboutPanel() {
  return h('details', { class: 'panel more' },
    h('summary', {}, 'このアプリについて'),
    h('p', { class: 'note', text: `版 ${APP_VERSION}。自分の勉強用。問題は IPA の公式サイトの過去問 PDF（修了試験・科目A公開問題）から作った問題集で、このサイト（アプリのコード）には入っていない。端末の中と、自分のアカウントでしか読めないサーバーの行にだけ置いている。` }),
    h('p', { class: 'note', text: '合格の目安は修了試験の合格基準（60 問中 36 問・6 割）。分野はシラバスをもとに Claude が付けた。解説は Claude が書いたもので、公式のものではない。' }));
}
