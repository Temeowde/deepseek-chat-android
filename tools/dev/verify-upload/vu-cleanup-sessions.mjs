/*
 * 清理：删除本轮测试留下的会话（标题为空但消息里含 VR 测试标记的失败发送会话），
 * 并输出会话总数是否回到 743 基线。
 */
import { connect, ensureForward, sleep } from './vu-lib.mjs';

await ensureForward();
const cdp = await connect();
const out = {};
try {
  out.version = await cdp.evaluate(`document.querySelector('meta[name="application-version"]')?.content ?? null`);
  out.deleted = await cdp.evaluate(`(async () => {
    const open = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const db = await open('chat-demo');
    const all = (store) => new Promise((res, rej) => { const tx = db.transaction(store, 'readonly'); const rq = tx.objectStore(store).getAll(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    const write = (store, fn) => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); const rq = fn(tx.objectStore(store)); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    const summaries = await all('sessionSummaries');
    const sessions = await all('sessions');
    const sessionById = new Map(sessions.map((s) => [s.id, s]));
    const targets = [];
    for (const summary of summaries) {
      const session = sessionById.get(summary.id);
      const text = JSON.stringify(session ? session.messages : '');
      const ownSession = /VR图片内联|VR真实PDF|VR 浏览器生成PDF|VR PDF 诊断|VR DOCX|VR TXT|VR真实PDF本地解析/.test(text);
      if (ownSession) targets.push({ id: summary.id, title: summary.title, fileIds: summary.fileIds || [] });
    }
    const blobIds = [...new Set(targets.flatMap((item) => item.fileIds))];
    for (const item of targets) {
      await write('sessions', (store) => store.delete(item.id));
      await write('sessionSummaries', (store) => store.delete(item.id));
      await write('sessionsStaging', (store) => store.delete(item.id));
    }
    for (const id of blobIds) await write('files', (store) => store.delete(id));
    db.close();
    return { deleted: targets.map((item) => ({ id: item.id, title: item.title })), blobs: blobIds.length };
  })()`);
  await cdp.reload();
  await sleep(1200);
  out.after = await cdp.evaluate(`(async () => {
    const open = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (db, store) => new Promise((res, rej) => { const tx = db.transaction(store, 'readonly'); const rq = tx.objectStore(store).getAll(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    const db = await open('chat-demo');
    const summaries = await all(db, 'sessionSummaries');
    const sessions = await all(db, 'sessions');
    db.close();
    return { summaries: summaries.length, sessions: sessions.length, titles: summaries.filter((s) => /VR/.test(s.title || '')).map((s) => s.title) };
  })()`);
  out.keyLen = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length`);
  out.provider = await cdp.evaluate(`window.chatDisplayPrefs?.read?.('provider', '')`);
  out.custom = await cdp.evaluate(`(() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })()`);
  out.body = await cdp.evaluate('(document.body.innerText || "").slice(0, 150)');
} finally {
  cdp.close();
}
console.log(JSON.stringify(out, null, 2));
