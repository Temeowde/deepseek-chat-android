/*
 * 4.6.50 冒烟：切到本地 mock 自定义供应商，新建会话发一条消息，确认能正常出字且无报错；
 * 记录发送期间「自动备份 last-attempt」是否变化（验证流式期间跳过备份）；
 * 测完恢复供应商/自定义配置并删除测试会话（按新会话 id 精确删除）。
 */
import http from 'node:http';
import { appendFileSync, writeFileSync } from 'node:fs';
import { adb, appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';

const MOCK_PORT = 11534;
const LOG_FILE = 'send-verify-v50.log';
try { writeFileSync(LOG_FILE, ''); } catch {}
const log = (...a) => {
  const line = a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
  try { appendFileSync(LOG_FILE, line + '\n'); } catch {}
  console.log(line);
};
const step = (name) => log(`[step] ${name}`);
process.on('uncaughtException', (e) => { log('[uncaught]', String(e && e.stack || e)); process.exit(3); });
process.on('unhandledRejection', (e) => { log('[unhandledRejection]', String(e && e.stack || e)); process.exit(4); });
const out = {};
step('start');
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
step('forward');
forwardToApp();
step('connect');
const cdp = await connect();
step('connected');

const server = http.createServer((req, res) => {
  if (!/\/chat\/completions$/.test(req.url || '')) { res.writeHead(404); res.end('{}'); return; }
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache' });
  const parts = ['VR50-A', '本地 mock 流式回复，', '用于 4.6.50 冒烟。'];
  let i = 0;
  const send = () => {
    if (i >= parts.length) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.write(`data: ${JSON.stringify({ id: 'mock50', choices: [{ index: 0, delta: { content: parts[i] }, finish_reason: null }] })}\n\n`);
    i += 1;
    setTimeout(send, 150);
  };
  setTimeout(send, 300);
});
step('listen');
await new Promise((r) => server.listen(MOCK_PORT, '127.0.0.1', r));
step('listening');
try { adb('reverse', `tcp:${MOCK_PORT}`, `tcp:${MOCK_PORT}`); log('reverse ok'); } catch (e) { log('reverse err', String(e.message || e)); }
step('snapshot');

const snapshot = await cdp.evaluate(`(() => ({
  providerDisplay: window.chatDisplayPrefs.read('provider', '(none)'),
  providerLS: localStorage.getItem('chat-demo:provider'),
  custom: (() => { try { return window.CustomAndroid.getConfig(); } catch (e) { return String(e); } })(),
  localBackup: localStorage.getItem('chat-demo:local-backup'),
  lastAttempt: localStorage.getItem('chat-demo:local-backup-last-attempt'),
}))()`);
out.snapshot = snapshot;
log('snapshot:', JSON.stringify(snapshot));
const originalProvider = snapshot.providerDisplay && snapshot.providerDisplay !== '(none)' ? snapshot.providerDisplay : 'deepseek';
const originalCustom = snapshot.custom && snapshot.custom !== '{}' ? JSON.parse(snapshot.custom) : null;

const before = await cdp.evaluate(`(async () => {
  const openDb = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const db = await openDb('chat-demo');
  const all = (s) => new Promise((res, rej) => { const tx = db.transaction(s, 'readonly'); const r = tx.objectStore(s).getAllKeys(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const ids = { sessions: await all('sessions'), summaries: await all('sessionSummaries') };
  db.close();
  return ids;
})()`);
out.beforeIds = { sessions: before.sessions.length, summaries: before.summaries.length };
log('before counts:', JSON.stringify(out.beforeIds));

const setup = await cdp.evaluate(`(() => {
  const out = {};
  try { out.save = window.CustomAndroid.saveConfig(JSON.stringify({ name: 'PERF-MOCK50', baseUrl: 'http://127.0.0.1:${MOCK_PORT}/v1', model: 'mock-perf', apiKey: 'sk-perf-mock' })); } catch (e) { out.err = String(e); }
  try { out.providerSave = window.chatDisplayPrefs.save('provider', 'custom'); localStorage.setItem('chat-demo:provider', 'custom'); out.read = window.chatDisplayPrefs.read('provider', ''); } catch (e) { out.provErr = String(e); }
  return out;
})()`);
log('setup:', JSON.stringify(setup));
await cdp.send('Page.reload', {});
await sleep(2500);
for (let i = 0; i < 40; i += 1) { try { if (await cdp.evaluate(`!!document.querySelector('textarea')`)) break; } catch {} await sleep(250); }
await sleep(900);
const gate = await cdp.evaluate(`({ display: window.chatDisplayPrefs.read('provider',''), cfg: (() => { try { return window.CustomAndroid.getConfig(); } catch (e) { return ''; } })() })`);
out.gate = gate;
if (gate.display !== 'custom' || !String(gate.cfg).includes('127.0.0.1')) {
  log('ABORT: provider 未切换成功');
  await cdp.evaluate(`(() => { try { window.chatDisplayPrefs.save('provider', ${JSON.stringify(originalProvider)}); localStorage.setItem('chat-demo:provider', ${JSON.stringify(originalProvider)}); } catch (e) {} try { ${originalCustom ? `window.CustomAndroid.saveConfig(JSON.stringify(${JSON.stringify(originalCustom)}))` : 'window.CustomAndroid.clear()'}; } catch (e) {} return true; })()`);
  try { adb('reverse', '--remove', `tcp:${MOCK_PORT}`); } catch {}
  server.close(); process.exit(2);
}

// 回首页（新对话）
await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /开启新对话/.test(x.getAttribute('aria-label'))); if (b) b.click(); return !!b; })()`);
await sleep(700);
const isHome = await cdp.evaluate(`(() => ({ textarea: !!document.querySelector('textarea'), body: document.body.innerText.slice(0, 60) }))()`);
out.home = isHome;

const tAttemptBefore = await cdp.evaluate(`localStorage.getItem('chat-demo:local-backup-last-attempt')`);
const sendRes = await cdp.evaluate(`(async () => {
  const ta = document.querySelector('textarea');
  const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  set.call(ta, 'VR-PERF 4.6.50 冒烟消息');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 150));
  const btn = Array.from(document.querySelectorAll('button')).find((b) => /发送|send/i.test(b.getAttribute('aria-label') || ''));
  if (!btn) return { error: 'no-send-button' };
  const t0 = performance.now();
  btn.click();
  const t = performance.now();
  while (performance.now() - t < 12000) {
    const txt = document.body.innerText || '';
    if (txt.includes('VR50-A') && txt.includes('冒烟。')) break;
    await new Promise((r) => setTimeout(r, 30));
  }
  await new Promise((r) => setTimeout(r, 600));
  const sc = document.querySelector('[data-chat-scroll]');
  const text = document.body.innerText || '';
  return {
    elapsedMs: Math.round(performance.now() - t0),
    sawMock: text.includes('VR50-A'), sawMockEnd: text.includes('冒烟。'),
    hasError: /发送失败|出错了|请求失败|网络错误/.test(text),
    chatText: sc ? (sc.innerText || '').slice(0, 240) : null,
    attemptNow: localStorage.getItem('chat-demo:local-backup-last-attempt'),
    attemptBefore: ${JSON.stringify(tAttemptBefore)},
  };
})()`);
out.send = sendRes;
log('send:', JSON.stringify(sendRes, null, 1));
adb('shell', 'screencap -p /sdcard/pr-send-v50.png'); adb('pull', '/sdcard/pr-send-v50.png', 'send-v50.png');

// 找新会话 id 并改名 + 清理
const afterIds = await cdp.evaluate(`(async () => {
  const openDb = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const db = await openDb('chat-demo');
  const all = (s) => new Promise((res, rej) => { const tx = db.transaction(s, 'readonly'); const r = tx.objectStore(s).getAllKeys(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const ids = { sessions: await all('sessions'), summaries: await all('sessionSummaries') };
  db.close();
  return ids;
})()`);
const oldSessions = new Set(before.sessions);
const newSessionIds = afterIds.sessions.filter((id) => !oldSessions.has(id));
out.afterIds = { sessions: afterIds.sessions.length, summaries: afterIds.summaries.length, newSessionIds };
log('new sessions:', JSON.stringify(newSessionIds));

if (newSessionIds.length) {
  const cleanupTest = await cdp.evaluate(`(async () => {
    const ids = ${JSON.stringify(newSessionIds)};
    const openDb = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const db = await openDb('chat-demo');
    const get = (s, k) => new Promise((res, rej) => { const tx = db.transaction(s, 'readonly'); const r = tx.objectStore(s).get(k); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const put = (s, o) => new Promise((res, rej) => { const tx = db.transaction(s, 'readwrite'); tx.objectStore(s).put(o); tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error); });
    const del = (s, k) => new Promise((res, rej) => { const tx = db.transaction(s, 'readwrite'); tx.objectStore(s).delete(k); tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error); });
    const info = [];
    for (const id of ids) {
      const session = await get('sessions', id);
      info.push({ id, title: session ? session.title : null, messages: session ? (session.messages || []).length : 0, hasMock: session ? JSON.stringify(session.messages || []).includes('VR50-A') : false });
      if (session) { session.title = 'VR-PERF-SEND-50'; await put('sessions', session); }
      await del('sessions', id);
      await del('sessionSummaries', id);
    }
    const count = (s) => new Promise((res, rej) => { const tx = db.transaction(s, 'readonly'); const r = tx.objectStore(s).count(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const counts = { sessions: await count('sessions'), summaries: await count('sessionSummaries'), files: await count('files') };
    db.close();
    return { info, counts };
  })()`);
  out.cleanupTest = cleanupTest;
  log('cleanup test session:', JSON.stringify(cleanupTest, null, 1));
}

// 恢复供应商与自定义配置
const restore = await cdp.evaluate(`(() => {
  const out = {};
  try { window.chatDisplayPrefs.save('provider', ${JSON.stringify(originalProvider)}); localStorage.setItem('chat-demo:provider', ${JSON.stringify(originalProvider)}); out.provider = window.chatDisplayPrefs.read('provider', ''); } catch (e) { out.provErr = String(e); }
  try { ${originalCustom ? `window.CustomAndroid.saveConfig(JSON.stringify(${JSON.stringify(originalCustom)})); out.custom = 'restored';` : 'window.CustomAndroid.clear(); out.custom = "cleared";'} } catch (e) { out.customErr = String(e); }
  try { localStorage.setItem('chat-demo:local-backup', ${JSON.stringify(snapshot.localBackup ?? 'true')}); out.localBackup = localStorage.getItem('chat-demo:local-backup'); } catch (e) {}
  return out;
})()`);
out.restore = restore;
log('restore:', JSON.stringify(restore));
await cdp.send('Page.reload', {});
await sleep(2200);
try { adb('reverse', '--remove', `tcp:${MOCK_PORT}`); } catch {}
server.close();
import('node:fs').then((fs) => fs.writeFileSync('send-verify-v50.json', JSON.stringify(out, null, 2)));
log('done');
