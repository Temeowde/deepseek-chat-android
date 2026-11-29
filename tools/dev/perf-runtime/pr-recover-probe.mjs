/* 事故恢复：检查 IDB 现状 + 本机备份文件，找回被误删的会话。 */
import { adb, appPid, forwardToApp, connect } from './pr-lib.mjs';
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();

const idb = await cdp.evaluate(`(async () => {
  const openDb = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const db = await openDb('chat-demo');
  const all = (s) => new Promise((res, rej) => { const tx = db.transaction(s, 'readonly'); const r = tx.objectStore(s).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const sessions = await all('sessions');
  const summaries = await all('sessionSummaries');
  const now = Date.now();
  const recent = sessions.map(s => ({ id: s.id, title: s.title, createdAt: s.createdAt, updatedAt: s.updatedAt, messages: (s.messages||[]).length,
    mock: JSON.stringify(s.messages||[]).includes('MOCK-') })).sort((a,b)=>(b.updatedAt||0)-(a.updatedAt||0)).slice(0, 8);
  db.close();
  return { sessionCount: sessions.length, summaryCount: summaries.length, recent,
    hasTarget: sessions.some(s => s.id === 'off_853bad2c-2e4e-489a-a939-b13de7d1a1e5') };
})()`);
console.log('IDB:', JSON.stringify(idb, null, 2));

const backups = await cdp.evaluate(`(() => {
  const out = {};
  try { out.support = typeof window.__localBackupDebug === 'object' ? Object.keys(window.__localBackupDebug) : null; } catch (e) { out.supportErr = String(e); }
  try { out.list = typeof window.__localBackupScan === 'function' ? 'scan-fn' : null; } catch (e) {}
  return out;
})()`);
console.log('backup globals:', JSON.stringify(backups));
cdp.close();
