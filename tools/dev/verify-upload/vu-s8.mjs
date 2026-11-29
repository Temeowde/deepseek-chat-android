/*
 * 场景8（历史会话）：刷新后已发送附件是否仍显示（用场景3/4 真实发送的会话）；
 * 另抽查既有「导入历史会话」里只有 serverId、没有本地原件的附件显示情况（只读，不发请求）。
 * 结束后按 IndexedDB 精确删除 VR- 测试会话并校验会话数回到基线。
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ensureForward, readComposer, screenshot, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const result = {};

const idbList = (cdp) =>
  cdp.evaluate(`(async () => {
    const open = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const all = (db, store) => new Promise((res, rej) => { const tx = db.transaction(store, 'readonly'); const rq = tx.objectStore(store).getAll(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    const db = await open('chat-demo');
    const summaries = await all(db, 'sessionSummaries');
    const sessions = await all(db, 'sessions');
    const files = await all(db, 'files');
    db.close();
    return {
      summaryCount: summaries.length,
      sessionCount: sessions.length,
      blobIds: files.map((f) => f.id),
      vr: summaries.filter((s) => /VR/i.test(s.title || '')).map((s) => ({ id: s.id, title: s.title, updatedAt: s.updatedAt, fileIds: s.fileIds })),
      importedWithServerIds: sessions
        .filter((s) => !/VR/i.test(s.title || '') && (s.messages || []).some((m) => (m.files || []).some((f) => f.serverId)))
        .slice(0, 5)
        .map((s) => ({
          id: s.id,
          title: s.title,
          updatedAt: s.updatedAt,
          files: (s.messages || []).flatMap((m) => (m.files || []).map((f) => ({ id: f.id, serverId: f.serverId, name: f.name, hasRemote: !!f.remoteUrl, isImage: f.isImage }))).slice(0, 6),
        })),
    };
  })()`);

const openSessionByTitle = (cdp, title) =>
  cdp.evaluate(`(() => {
    const items = [...document.querySelectorAll('div[class*=item]')].filter((el) => el.offsetParent);
    const target = items.find((el) => (el.textContent || '').trim().startsWith(${JSON.stringify(title)}));
    if (!target) return null;
    target.click();
    return (target.textContent || '').trim().slice(0, 40);
  })()`);

const closeSider = (cdp) =>
  cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '返回对话列表'); if (b && b.offsetParent) { b.click(); return 'back'; } return 'none'; })()`);

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
try {
  await cdp.reload();
  await sleep(1200);
  result.version = await cdp.evaluate(`document.querySelector('meta[name="application-version"]')?.content ?? null`);
  result.before = await idbList(cdp);
  result.baselineCounts = { summaries: result.before.summaryCount, sessions: result.before.sessionCount };

  // 打开「VR图片内联测试」会话，确认刷新后图片附件仍显示
  await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '打开边栏'); if (b) b.click(); return true; })()`);
  await sleep(800);
  result.opened = await openSessionByTitle(cdp, 'VR图片内联测试');
  await sleep(1500);
  result.historyImageSession = await cdp.evaluate(`(() => {
    const imgs = [...document.querySelectorAll('img[alt]')].map((img) => ({ alt: img.alt, src: (img.src || '').slice(0, 40), visible: !!img.offsetParent }));
    return {
      body: (document.body.innerText || '').slice(0, 700),
      images: imgs,
      hasUserFileCard: /vr-tiny\\.png/.test(document.body.innerText || ''),
    };
  })()`);
  await screenshot(cdp, join(OUT, 'screenshots', 's8-history-image.png'));

  // 抽查导入历史会话（serverId + 无本地原件）的附件显示
  const imported = result.before.importedWithServerIds.find((item) => item.files.length > 0);
  if (imported) {
    await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '打开边栏'); if (b) b.click(); return true; })()`);
    await sleep(700);
    result.openedImported = await openSessionByTitle(cdp, imported.title);
    await sleep(1600);
    result.importedSessionView = await cdp.evaluate(`(() => ({
      body: (document.body.innerText || '').slice(0, 500),
      imageCount: document.querySelectorAll('img[alt]').length,
      fileCardTexts: [...document.querySelectorAll('[class*=subCaption]')].map((el) => (el.textContent || '').trim()).slice(0, 8),
    }))()`);
    await screenshot(cdp, join(OUT, 'screenshots', 's8-imported-session.png'));
  }

  // 删除 VR- 测试会话（IDB 精确删除 + 相关 blob）
  result.deleted = await cdp.evaluate(`(async () => {
    const open = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const db = await open('chat-demo');
    const all = (store) => new Promise((res, rej) => { const tx = db.transaction(store, 'readonly'); const rq = tx.objectStore(store).getAll(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    const write = (store, fn) => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); const rq = fn(tx.objectStore(store)); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
    const summaries = await all('sessionSummaries');
    const sessions = await all('sessions');
    const targets = summaries.filter((s) => /VR/i.test(s.title || ''));
    const targetIds = new Set(targets.map((s) => s.id));
    const blobIds = new Set(targets.flatMap((s) => s.fileIds || []));
    for (const id of targetIds) {
      await write('sessions', (store) => store.delete(id));
      await write('sessionSummaries', (store) => store.delete(id));
      await write('sessionsStaging', (store) => store.delete(id));
      await write('sessionSummariesStaging', (store) => store.delete(id)).catch(() => {});
    }
    for (const id of blobIds) await write('files', (store) => store.delete(id));
    db.close();
    return { deletedSessions: [...targetIds], deletedBlobs: [...blobIds], remainingVR: targets.length };
  })()`);
  await cdp.reload();
  await sleep(1200);
  result.after = await idbList(cdp);
  result.afterCounts = { summaries: result.after.summaryCount, sessions: result.after.sessionCount };
  result.finalBody = await cdp.evaluate('(document.body.innerText || "").slice(0, 200)');
} finally {
  cdp.close();
}
writeFileSync(join(OUT, 's8-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
