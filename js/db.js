// @ts-check
// 端末の中の保存（IndexedDB）。鍵と値を入れておくだけの 1 つの入れ物（kv）を使う。
// 問題集（約 3.6MB、図つき）と記録はここに置く。localStorage は小さく（約 5MB）、同じサイトの単語カードと分け合っているので使わない。
//
// 鍵の決まり
//   bank:meta       問題集の目次（回の id と印・図の id と印・作った日時・送信待ちか）
//   exam:<id>       1 回分の問題
//   fig:<id>        図（base64）
//   rec:attempts    答えの記録の配列
//   rec:sessions    本番形式の結果の配列
//   rec:flags       見直し印 { 問題 id: { flagged, at } }
//   rec:outbox      送信待ち
//   sync:cursors    同期の目印（表ごとの updated_at）
//   sync:owner      端末の記録が、どのアカウントのものか

const DB_NAME = 'fe';
const STORE = 'kv';

/** @type {Promise<IDBDatabase>|null} */
let opening = null;

/** @returns {Promise<IDBDatabase>} */
function open() {
  if (opening) return opening;
  opening = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => {
      const db = req.result;
      // ほかのタブが版を上げようとしたら閉じる（止まったままにしない）
      db.onversionchange = () => { db.close(); opening = null; };
      resolve(db);
    };
    req.onerror = () => { opening = null; reject(req.error ?? new Error('IndexedDB を開けませんでした')); };
    req.onblocked = () => { /* 古いタブが開いている。閉じられれば進む */ };
  });
  return opening;
}

/**
 * @template T
 * @param {IDBTransactionMode} mode
 * @param {(store: IDBObjectStore) => IDBRequest|void} fn
 * @returns {Promise<T>}
 */
async function run(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(/** @type {T} */ (req ? req.result : undefined));
    tx.onerror = () => reject(tx.error ?? new Error('保存できませんでした'));
    tx.onabort = () => reject(tx.error ?? new Error('保存を取りやめました（容量がいっぱいかもしれません）'));
  });
}

/** @param {string} key @returns {Promise<any>} */
export function get(key) {
  return run('readonly', (s) => s.get(key));
}

/** @param {string[]} keys @returns {Promise<any[]>} */
export async function getMany(keys) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const s = tx.objectStore(STORE);
    /** @type {any[]} */
    const out = new Array(keys.length);
    keys.forEach((k, i) => { const r = s.get(k); r.onsuccess = () => { out[i] = r.result; }; });
    tx.oncomplete = () => resolve(out);
    tx.onerror = () => reject(tx.error);
  });
}

/** @param {string} key @param {any} value */
export function set(key, value) {
  return run('readwrite', (s) => s.put(value, key));
}

/**
 * まとめて書く（1 つの取引で。途中で失敗したら全部書かない）
 * @param {[string, any][]} entries
 * @param {string[]} [removeKeys]
 */
export function setMany(entries, removeKeys = []) {
  return run('readwrite', (s) => {
    for (const k of removeKeys) s.delete(k);
    for (const [k, v] of entries) s.put(v, k);
  });
}

/** @param {string} key */
export function del(key) {
  return run('readwrite', (s) => s.delete(key));
}

/** 鍵の一覧（頭の文字で絞る） @param {string} prefix @returns {Promise<string[]>} */
export async function keys(prefix) {
  const all = /** @type {IDBValidKey[]} */ (await run('readonly', (s) => s.getAllKeys()));
  return all.map(String).filter((k) => k.startsWith(prefix));
}

/** ブラウザに「消さないで」と頼む（iPhone で使わないとデータが消されることがあるため） */
export async function askPersist() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* 頼めなくても動く */ }
}
