// @ts-check
// アプリの中の確認ダイアログ（単語カードの app/js/ui/dialog.js と同じ作り）。ブラウザ標準の confirm() は使わない。

import { h } from './dom.js';

/**
 * @typedef {Object} DialogAction
 * @property {string} label
 * @property {string} value
 * @property {'primary'|'secondary'|'danger'|'ghost'} [variant]
 * @property {boolean} [autofocus]
 */

/**
 * ダイアログを開いて、押されたボタンの value を返す。Esc や閉じたときは null
 * @param {{ title: string, body?: string, content?: Node, actions: DialogAction[] }} opts
 * @returns {Promise<string|null>}
 */
export function openDialog(opts) {
  const opener = /** @type {HTMLElement|null} */ (document.activeElement);
  return new Promise((resolve) => {
    const titleId = `dlg-${Math.random().toString(36).slice(2)}`;
    /** @type {string|null} */
    let result = null;
    const dlg = /** @type {HTMLDialogElement} */ (h('dialog', { 'aria-labelledby': titleId },
      h('h2', { id: titleId, text: opts.title }),
      opts.body ? h('p', { text: opts.body }) : null,
      opts.content ?? null,
      h('div', { class: 'actions' },
        opts.actions.map((a) => h('button', {
          type: 'button',
          class: `btn${a.variant && a.variant !== 'secondary' ? ' btn-' + a.variant : ''}`,
          autofocus: a.autofocus ?? false,
          onclick: () => { result = a.value; dlg.close(); },
        }, a.label))),
    ));
    dlg.addEventListener('close', () => {
      dlg.remove();
      opener?.focus?.();
      resolve(result);
    });
    document.body.append(dlg);
    dlg.showModal();
  });
}
