/* 恢复准备：查看 files 表里目标附件记录 + 一个真实本地会话的完整消息结构。只读。 */
import { appPid, forwardToApp, connect } from './pr-lib.mjs';
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();
const out = await cdp.evaluate(`(async () => {
  const openDb = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const db = await openDb('chat-demo');
  const get = (store, key) => new Promise((res, rej) => { const tx = db.transaction(store, 'readonly'); const r = tx.objectStore(store).get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const file = await get('files', 'of_file-77d4159b-eb4a-4360-adb0-0bcb42790164');
  const session = await get('sessions', 'off_766dba80-b994-4b63-a844-7391a0aeee8e');
  const sum = await get('sessionSummaries', 'off_766dba80-b994-4b63-a844-7391a0aeee8e');
  const keys = file ? Object.keys(file).map(k => k + ':' + (typeof file[k]) + (file[k] && typeof file[k] === 'object' ? '(' + Object.keys(file[k]).join('|') + ')' : '')) : null;
  db.close();
  return {
    fileKeys: keys,
    fileSample: file ? JSON.stringify({ ...file, blob: file.blob ? '[Blob ' + file.blob.size + ']' : undefined }).slice(0, 900) : null,
    session: JSON.stringify(session).slice(0, 1600),
    summary: JSON.stringify(sum),
  };
})()`);
console.log(JSON.stringify(out, null, 2));
cdp.close();
