/* 只读：dump localStorage 全部值 + IndexedDB 库/表结构 + 会话数量。 */
import { appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';

if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp(); await sleep(250);
const cdp = await connect();

const ls = await cdp.evaluate(`(() => {
  const out = {};
  for (const k of Object.keys(localStorage)) {
    let v = localStorage.getItem(k);
    if (v && v.length > 600) v = v.slice(0, 600) + '…(' + localStorage.getItem(k).length + ' chars)';
    out[k] = v;
  }
  return out;
})()`);
console.log('=== localStorage ===');
console.log(JSON.stringify(ls, null, 2));

const idb = await cdp.evaluate(`(async () => {
  const out = {};
  try {
    out.dbs = (await indexedDB.databases()).map(d => d.name + '@' + d.version);
  } catch (e) { out.dbsErr = String(e); }
  const openDb = (name) => new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  out.stores = {};
  for (const dbName of (out.dbs || []).map(s => s.split('@')[0])) {
    try {
      const db = await openDb(dbName);
      const names = Array.from(db.objectStoreNames);
      const detail = {};
      for (const n of names) {
        const tx = db.transaction(n, 'readonly');
        const store = tx.objectStore(n);
        const count = await new Promise((res) => { const r = store.count(); r.onsuccess = () => res(r.result); r.onerror = () => res(-1); });
        detail[n] = { count, keyPath: store.keyPath, indexes: Array.from(store.indexNames) };
      }
      out.stores[dbName] = { version: db.version, names, detail };
      db.close();
    } catch (e) { out.stores[dbName] = { err: String(e) }; }
  }
  return out;
})()`);
console.log('=== IndexedDB ===');
console.log(JSON.stringify(idb, null, 2));

cdp.close();
