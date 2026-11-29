/*
 * 清理本次运行时验证在设备上创建的测试会话（标题以 VR- 开头）。
 * 只删除匹配的会话及其未被其他会话引用的本地附件；不碰其他会话。
 * 先用 dry-run 查看清单：node vr-cleanup.mjs
 * 确认后执行：node vr-cleanup.mjs --yes
 */
import { connect, sleep } from './vr-lib.mjs';

const apply = process.argv.includes('--yes');
const cdp = await connect();
await cdp.reload();
await sleep(800);

const summaryReader = `
  const readAll = (storeName) => new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
`;

const result = await cdp.evaluate(`(async () => {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('chat-demo');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  ${summaryReader}
  const summaries = await readAll('sessionSummaries');
  /* 精确定位本次测试会话：用户消息正文以 VR- 开头（测试标记），或带测试图片 vr-pixel.png。 */
  const sessions = await readAll('sessions');
  const isTestSession = (session) =>
    Array.isArray(session.messages) &&
    session.messages.some(
      (message) =>
        message &&
        message.role === 'user' &&
        ((typeof message.content === 'string' && message.content.startsWith('VR-')) ||
          (Array.isArray(message.files) &&
            message.files.some((file) => file && file.name === 'vr-pixel.png')))
    );
  const testSessionIds = new Set(sessions.filter(isTestSession).map((session) => session.id));
  const summaryById = new Map(summaries.map((summary) => [summary.id, summary]));
  const targets = [...testSessionIds].map((id) => {
    const summary = summaryById.get(id) || {};
    return { id, title: summary.title ?? null, updatedAt: summary.updatedAt, fileIds: summary.fileIds || [] };
  });
  if (${apply ? 'false' : 'true'}) {
    return { dryRun: true, totalSessions: summaries.length, testSessionCount: targets.length, targets };
  }
  const deleted = await new Promise((resolve, reject) => {
    const tx = db.transaction(['sessions', 'sessionSummaries', 'files'], 'readwrite');
    const sessionsStore = tx.objectStore('sessions');
    const summariesStore = tx.objectStore('sessionSummaries');
    const files = tx.objectStore('files');
    const fileIds = [...new Set(targets.flatMap((t) => t.fileIds))];
    for (const target of targets) {
      sessionsStore.delete(target.id);
      summariesStore.delete(target.id);
    }
    for (const fileId of fileIds) {
      const count = summariesStore.index('fileIds').count(fileId);
      count.onsuccess = () => {
        if (count.result === 0) files.delete(fileId);
      };
    }
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('transaction aborted'));
  });
  const removedLocal = [];
  for (let i = localStorage.length - 1; i >= 0; i -= 1) {
    const key = localStorage.key(i);
    if (targets.some((target) => key.includes(target.id))) {
      localStorage.removeItem(key);
      removedLocal.push(key);
    }
  }
  return { dryRun: false, deleted, totalSessionsBefore: summaries.length, targets, removedLocal };
})()`);

console.log(JSON.stringify(result, null, 2));

if (apply) {
  await cdp.reload();
  await sleep(1000);
  const after = await cdp.evaluate(`(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('chat-demo');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    ${summaryReader}
    const summaries = await readAll('sessionSummaries');
    return {
      totalSessions: summaries.length,
      vrLeft: summaries.filter((s) => typeof s.title === 'string' && s.title.startsWith('VR-')).map((s) => s.title),
      titles: summaries.map((s) => s.title).slice(0, 15),
    };
  })()`);
  console.log('清理后 =', JSON.stringify(after, null, 2));
}

cdp.close();
