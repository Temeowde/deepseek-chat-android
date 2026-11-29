/*
 * 事故恢复：把误删的会话 off_853bad2c-2e4e-489a-a939-b13de7d1a1e5（"模型参数拒绝报错解决"）
 * 从 2026-11-28 17:26 的本机自动备份恢复回 IndexedDB；同时删除本次测试创建的 2 个 mock 会话。
 * 备份为导出格式（fragments），这里按 toLocal 的等价映射还原为本地消息结构。
 */
import { readFileSync } from 'node:fs';
import { adb, appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';

const TARGET_ID = 'off_853bad2c-2e4e-489a-a939-b13de7d1a1e5';
const BACKUP_FILE = 'recover/auto172616/chat_sessions/' + TARGET_ID + '.json';
const MOCK_IDS = ['b2441b8b-996c-4b8f-9847-cb554ea9ad94', '5747b08c-d7f8-43e4-8555-92ee177ecf71'];

if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();

const file = JSON.parse(readFileSync(BACKUP_FILE, 'utf8'));
const time = (iso) => Date.parse(iso);
const messages = [];
let userMsg = null;
for (const m of file.messages) {
  const id = String(m.id);
  if (m.role === 'USER') {
    const req = m.fragments.find((f) => f.type === 'REQUEST');
    const fileFrag = m.fragments.find((f) => f.type === 'FILE');
    const files = (fileFrag?.files || []).map((entry) => ({
      id: entry.id,
      serverId: null,
      name: entry.file_name,
      size: entry.file_size,
      isImage: entry.is_image === true,
      mimeType: /\.webp$/i.test(entry.file_name || '') ? 'image/webp' : /\.png$/i.test(entry.file_name || '') ? 'image/png' : /\.jpe?g$/i.test(entry.file_name || '') ? 'image/jpeg' : '',
    }));
    userMsg = { id, role: 'user', content: req?.content ?? '', files, createdAt: time(m.inserted_at), parentId: null };
    messages.push(userMsg);
  } else {
    const resp = m.fragments.find((f) => f.type === 'RESPONSE');
    messages.push({
      id,
      role: 'assistant',
      createdAt: time(m.inserted_at),
      model: null,
      thinking: m.thinking_enabled === true,
      search: m.search_enabled === true,
      prefix: true,
      status: 'done',
      blocks: [{ type: 'text', text: resp?.content ?? '' }],
      parentId: String(m.parent_id ?? ''),
    });
  }
}
// 建链：按 toLocal buildTree 的等价规则
messages.sort((a, b) => Number(a.id) - Number(b.id));
let prev = null;
for (const msg of messages) {
  if (prev) { msg.parentId = prev.id; prev.selectedChildId = msg.id; }
  else { msg.parentId = null; }
  prev = msg;
}
if (prev) delete prev.selectedChildId;
const rootMessageId = messages[0]?.id ?? null;
const payload = {
  session: {
    id: file.id,
    title: file.title ?? '',
    pinned: file.pinned === true,
    createdAt: time(file.inserted_at),
    updatedAt: time(file.updated_at),
    messages,
    rootMessageId,
  },
  summary: {
    id: file.id,
    title: file.title ?? '',
    pinned: file.pinned === true,
    createdAt: time(file.inserted_at),
    updatedAt: time(file.updated_at),
    fileIds: messages.flatMap((m) => (m.files || []).map((f) => f.id)),
  },
};
console.log('payload:', JSON.stringify({ session: { ...payload.session, messages: payload.session.messages.map((m) => ({ id: m.id, role: m.role, files: (m.files || []).length, blocks: m.blocks?.length, contentLen: m.content?.length })) }, summary: payload.summary }, null, 2));

const result = await cdp.evaluate(`(async () => {
  const payload = ${JSON.stringify(payload)};
  const mockIds = ${JSON.stringify(MOCK_IDS)};
  const openDb = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const db = await openDb('chat-demo');
  const put = (store, obj) => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(obj); tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error); });
  const del = (store, key) => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).delete(key); tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error); });
  const out = {};
  out.restoredSession = await put('sessions', payload.session);
  out.restoredSummary = await put('sessionSummaries', payload.summary);
  out.deleted = {};
  for (const id of mockIds) {
    out.deleted[id] = [await del('sessions', id), await del('sessionSummaries', id)];
  }
  const count = (s) => new Promise((res, rej) => { const tx = db.transaction(s, 'readonly'); const r = tx.objectStore(s).count(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const has = (s, key) => new Promise((res, rej) => { const tx = db.transaction(s, 'readonly'); const r = tx.objectStore(s).getKey(key); r.onsuccess = () => res(!!r.result); r.onerror = () => rej(r.error); });
  out.counts = { sessions: await count('sessions'), summaries: await count('sessionSummaries'), files: await count('files') };
  out.targetPresentInSessions = await has('sessions', payload.session.id);
  out.targetPresentInSummaries = await has('sessionSummaries', payload.session.id);
  db.close();
  return out;
})()`);
console.log('restore result:', JSON.stringify(result, null, 2));

// 重载，让 store 从 IDB 重新水合，并校验渲染
try { await cdp.send('Page.reload', {}); } catch {}
await sleep(1500);
for (let i = 0; i < 50; i += 1) {
  try { if (await cdp.evaluate(`!!document.querySelector('textarea')`)) break; } catch {}
  await sleep(250);
}
await sleep(1200);
const verify = await cdp.evaluate(`(async () => {
  const out = {};
  try {
    const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /打开边栏/.test(x.getAttribute('aria-label')));
    if (b) b.click();
  } catch (e) {}
  await new Promise((r) => setTimeout(r, 500));
  const row = document.querySelector('[data-session-id="${TARGET_ID}"]');
  out.rowPresent = !!row;
  out.rowTitle = row ? (row.innerText || '').split('\\n')[0] : null;
  out.totalRows = document.querySelectorAll('[data-session-id]').length;
  if (row) row.click();
  await new Promise((r) => setTimeout(r, 1500));
  const scroller = document.querySelector('[data-chat-scroll]');
  out.chatText = (scroller ? scroller.innerText : document.body.innerText).slice(0, 400);
  out.messageBlocks = scroller ? scroller.querySelectorAll('[class*="message"]').length : 0;
  return out;
})()`);
console.log('verify:', JSON.stringify(verify, null, 2));
adb('shell', 'screencap -p /sdcard/pr-restore.png');
try { adb('pull', '/sdcard/pr-restore.png', 'restore-verify.png'); } catch (error) { console.log('screenshot pull fail:', String(error.message || error)); }
cdp.close();
