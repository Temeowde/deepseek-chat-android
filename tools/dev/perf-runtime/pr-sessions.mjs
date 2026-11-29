/* 只读：会话汇总记录结构 + 按消息数排序取最大的几个会话。 */
import { appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';

if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp(); await sleep(250);
const cdp = await connect();

const out = await cdp.evaluate(`(async () => {
  const openDb = (name) => new Promise((resolve, reject) => {
    const req = indexedDB.open(name);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const db = await openDb('chat-demo');
  const all = (storeName) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const summaries = await all('sessionSummaries');
  const sessions = await all('sessions');
  const shape = (obj) => {
    const o = {};
    for (const k of Object.keys(obj || {})) {
      const v = obj[k];
      if (Array.isArray(v)) o[k] = 'Array(' + v.length + ') ' + String(JSON.stringify(v[0])).slice(0, 160);
      else if (v && typeof v === 'object') o[k] = 'Object' + String(JSON.stringify(v)).slice(0, 160);
      else o[k] = v;
    }
    return o;
  };
  const byMsgs = summaries.slice().sort((a, b) => (b.messageCount || 0) - (a.messageCount || 0));
  const sessionShape = sessions[0] ? shape(sessions[0]) : null;
  const msgCounts = sessions.map(s => ({ id: s.id, keys: Object.keys(s).join(','), messages: Array.isArray(s.messages) ? s.messages.length : null }));
  msgCounts.sort((a, b) => (b.messages || 0) - (a.messages || 0));
  db.close();
  return {
    summaryCount: summaries.length,
    summaryShape: summaries[0] ? shape(summaries[0]) : null,
    topSummaries: byMsgs.slice(0, 8).map(s => ({
      id: s.id, title: s.title, messageCount: s.messageCount, updatedAt: s.updatedAt,
      kind: s.kind, pinned: s.pinned, fileIds: Array.isArray(s.fileIds) ? s.fileIds.length : undefined,
    })),
    sessionShape,
    topSessions: msgCounts.slice(0, 8),
    sampleSummaryRaw: JSON.stringify(byMsgs[0] || {}).slice(0, 1200),
  };
})()`);
console.log(JSON.stringify(out, null, 2));
cdp.close();
