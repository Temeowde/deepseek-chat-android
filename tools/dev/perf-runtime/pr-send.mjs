/*
 * 发送→首个文字 delta 延迟（本地 mock 自定义供应商，无真实 API 费用）。
 *
 * 做法：
 *  1) 本进程起 mock OpenAI 兼容 SSE 服务（127.0.0.1:11434），adb reverse 到手机；
 *  2) 通过 window.CustomAndroid.saveConfig + chatDisplayPrefs.save('provider','custom') 配置并切换供应商；
 *  3) 新建会话（测完删除），包装 CustomAndroid.chat / __customBridgeDeliver 记录各阶段时间，
 *     点击发送后用 MutationObserver+rAF 找首帧文字；
 *  4) 连做 3 次；然后关「本地保留」再连做 3 次对比；最后恢复原设置并删除测试会话。
 * 全程不改真实供应商 / 不调真实 API。
 */
import http from 'node:http';
import { writeFileSync } from 'node:fs';
import { adb, appPid, forwardToApp, connect, sleep, median } from './pr-lib.mjs';

const log = (...a) => console.log(...a);
const MOCK_PORT = Number(process.env.MOCK_PORT || 11534);
const psnap = [];

if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();

const evaluate = (expr, opts) => cdp.evaluate(expr, opts);

/* ---------------- mock 服务 ---------------- */
let mockCount = 0;
const mockMeta = [];
const server = http.createServer((req, res) => {
  const tRecv = Date.now();
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const at = new URL(req.url, `http://127.0.0.1:${MOCK_PORT}`);
    if (!/\/chat\/completions$/.test(at.pathname)) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end('{"error":{"message":"not found"}}');
      return;
    }
    mockCount += 1;
    const n = mockCount;
    const marker = `MOCK-${n}-`;
    const rec = { n, marker, tRecv, tFirstByte: null, tEnd: null, bytes: 0, path: at.pathname, bodyLen: body.length };
    mockMeta.push(rec);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
    });
    const parts = [marker + 'A', '一二三四五六七八九十', '，这是本地 mock 流式返回，用于测量首帧文字延迟。', '结尾。'];
    let i = 0;
    const send = () => {
      if (i >= parts.length) {
        rec.tEnd = Date.now();
        res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      const text = parts[i];
      i += 1;
      const payload = `data: ${JSON.stringify({ id: `mock-${n}`, choices: [{ index: 0, delta: { content: text }, finish_reason: null }] })}\n\n`;
      if (rec.tFirstByte === null) rec.tFirstByte = Date.now();
      rec.bytes += payload.length;
      res.write(payload);
      setTimeout(send, 130);
    };
    // 首帧延迟模拟真实首 token（300ms）
    setTimeout(send, 300);
  });
});
await new Promise((resolve) => server.listen(MOCK_PORT, '127.0.0.1', resolve));
log(`mock listening on ${MOCK_PORT}`);
try {
  adb('reverse', `tcp:${MOCK_PORT}`, `tcp:${MOCK_PORT}`);
  log('adb reverse ok:', adb('reverse', '--list').replace(/\n/g, ' | '));
} catch (error) {
  log('adb reverse 失败:', String(error.message || error));
}

/* ---------------- 原始状态快照 ---------------- */
const snapshot = await evaluate(`(() => ({
  providerDisplay: window.chatDisplayPrefs ? window.chatDisplayPrefs.read('provider', '(none)') : null,
  providerLS: localStorage.getItem('chat-demo:provider'),
  localBackup: localStorage.getItem('chat-demo:local-backup'),
  customConfig: (() => { try { return window.CustomAndroid ? window.CustomAndroid.getConfig() : null; } catch (e) { return String(e); } })(),
  hasToken: window.__official && window.__official.hasToken ? window.__official.hasToken() : null,
}))()`);
log('snapshot:', JSON.stringify(snapshot));
writeFileSync('send-snapshot.json', JSON.stringify(snapshot, null, 2));

const originalProvider = snapshot.providerDisplay && snapshot.providerDisplay !== '(none)' ? snapshot.providerDisplay : (snapshot.providerLS === 'custom' || snapshot.providerLS === 'workbuddy' ? snapshot.providerLS : 'deepseek');
const originalCustom = snapshot.customConfig && snapshot.customConfig !== '{}' ? JSON.parse(snapshot.customConfig) : null;
const originalLocalBackup = snapshot.localBackup; // 'true' / 'false' / null

/* ---------------- 配置 + 切换供应商 ---------------- */
const setup = await evaluate(`(() => {
  const out = {};
  try {
    const r = window.CustomAndroid.saveConfig(JSON.stringify({
      name: 'PERF-MOCK', baseUrl: 'http://127.0.0.1:${MOCK_PORT}/v1', model: 'mock-perf', apiKey: 'sk-perf-mock',
    }));
    out.saveConfig = r;
  } catch (e) { out.saveErr = String(e); }
  try { out.savedCfg = window.CustomAndroid.getConfig(); } catch (e) { out.cfgErr = String(e); }
  try {
    out.providerSave = window.chatDisplayPrefs ? window.chatDisplayPrefs.save('provider', 'custom') : 'no-prefs';
    localStorage.setItem('chat-demo:provider', 'custom');
    out.providerRead = window.chatDisplayPrefs ? window.chatDisplayPrefs.read('provider', '(none)') : null;
  } catch (e) { out.providerErr = String(e); }
  return out;
})()`);
log('setup:', JSON.stringify(setup));

/* ---------------- reload 并等待就绪 ---------------- */
const reload = async () => {
  try { await cdp.send('Page.reload', {}); } catch {}
  const t = Date.now();
  for (;;) {
    try { if (await evaluate(`!!document.querySelector('textarea') && !!window.chatDisplayPrefs`)) break; } catch {}
    if (Date.now() - t > 25000) throw new Error('reload 超时');
    await sleep(250);
  }
  await sleep(900);
};
await reload();
const providerNow = await evaluate(`({ display: window.chatDisplayPrefs.read('provider',''), ls: localStorage.getItem('chat-demo:provider'), cfg: (() => { try { return window.CustomAndroid.getConfig(); } catch (e) { return String(e); } })(), body: document.body.innerText.slice(0,80) })`);
log('provider now:', JSON.stringify(providerNow));

/* 安全闸门：供应商没切到 custom（或 mock 地址没生效）就绝不发送，避免误用真实 API */
const cfgObj = (() => { try { return JSON.parse(providerNow.cfg || '{}'); } catch { return {}; } })();
if (providerNow.display !== 'custom' || !String(cfgObj.baseUrl || '').includes('127.0.0.1')) {
  log('ABORT: provider/custom config 未生效，未发送任何消息');
  writeFileSync('send-abort.json', JSON.stringify({ snapshot, setup, providerNow }, null, 2));
  try {
    await evaluate(`(() => {
      try { window.chatDisplayPrefs.save('provider', ${JSON.stringify(originalProvider)}); localStorage.setItem('chat-demo:provider', ${JSON.stringify(originalProvider)}); } catch (e) {}
      try { if (${JSON.stringify(originalCustom)}) window.CustomAndroid.saveConfig(JSON.stringify(${JSON.stringify(originalCustom)})); else window.CustomAndroid.clear(); } catch (e) {}
      return true;
    })()`);
  } catch {}
  try { adb('reverse', '--remove', `tcp:${MOCK_PORT}`); } catch {}
  server.close();
  process.exit(2);
}

/* ---------------- 新会话 + 改名 VR-PERF-SEND ---------------- */
const newChat = await evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /开启新对话|new chat/i.test(x.getAttribute('aria-label')));
  if (!b) return 'no-newchat-button';
  b.click();
  return 'ok';
})()`);
log('newChat:', newChat);
await sleep(700);

const idbGet = async (expr) => evaluate(expr);
const activeId = await idbGet(`(async () => {
  const openDb = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const db = await openDb('chat-demo');
  const all = (s) => new Promise((res, rej) => { const tx = db.transaction(s, 'readonly'); const r = tx.objectStore(s).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const sessions = await all('sessions');
  db.close();
  const sorted = sessions.slice().sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return sorted[0] ? { id: sorted[0].id, createdAt: sorted[0].createdAt, messages: (sorted[0].messages || []).length, title: sorted[0].title } : null;
})()`);
log('activeId:', JSON.stringify(activeId));
const SESSION_ID = activeId?.id ?? null;

if (SESSION_ID) {
  const renamed = await evaluate(`(async () => {
    const openDb = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const db = await openDb('chat-demo');
    const put = (store, obj) => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).put(obj); tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error); });
    const out = { renamed: false };
    for (const store of ['sessions', 'sessionSummaries']) {
      const rec = await new Promise((res, rej) => { const tx = db.transaction(store, 'readonly'); const r = tx.objectStore(store).get(${JSON.stringify(SESSION_ID)}); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
      if (!rec) continue;
      out[store] = { before: rec.title };
      rec.title = 'VR-PERF-SEND';
      await put(store, rec);
      out[store].after = rec.title;
      out.renamed = true;
    }
    db.close();
    return out;
  })()`);
  log('rename:', JSON.stringify(renamed));
}

/* ---------------- 页内测量钩子 ---------------- */
const HOOKS = `(() => {
  if (!window.__sendHook) {
    window.__sendHook = { n: 0, runs: [], last: null };
  }
  const H = window.__sendHook;
  if (!window.__chatWrapped) {
    const orig = window.CustomAndroid.chat.bind(window.CustomAndroid);
    window.CustomAndroid.chat = (id, body) => {
      if (H.current) { H.current.tBridge = performance.now(); H.current.id = id; }
      return orig(id, body);
    };
    window.__chatWrapped = true;
  }
  if (!window.__deliverWrapped) {
    const origD = window.__customBridgeDeliver;
    window.__customBridgeDeliver = (id, payload) => {
      const cur = H.current;
      if (cur && cur.id === id) {
        cur.events = (cur.events || 0) + 1;
        if (cur.tFirstChunk == null) cur.tFirstChunk = performance.now();
        try {
          const p = JSON.parse(payload);
          if (p && p.type === 'chunk') {
            const d = p.data ? JSON.parse(p.data) : null;
            const content = d && d.choices && d.choices[0] && d.choices[0].delta && d.choices[0].delta.content;
            if (typeof content === 'string' && content && !cur.firstContent) cur.firstContent = content;
          }
          if (p && (p.type === 'done' || p.type === 'error')) { cur.tDone = performance.now(); cur.doneType = p.type; }
        } catch (e) {}
      }
      return origD(id, payload);
    };
    window.__deliverWrapped = true;
  }
  H.arm = (marker) => {
    const cur = { tClick: performance.now(), marker, tBridge: null, tFirstChunk: null, tFirstText: null, tDone: null, lts: [], events: 0, id: null };
    H.current = cur;
    let last = performance.now();
    let running = true;
    const poll = () => {
      if (!running) return;
      const now = performance.now();
      const dt = now - last; last = now;
      if (dt >= 50) cur.lts.push({ start: Math.round(now - dt), dur: Math.round(dt) });
      if (cur.tFirstText == null) {
        const txt = document.body.innerText || '';
        if (txt.indexOf(marker) >= 0) cur.tFirstText = performance.now();
      }
      requestAnimationFrame(poll);
    };
    requestAnimationFrame(poll);
    cur._stop = () => { running = false; };
    return cur.marker;
  };
  H.finish = () => {
    const cur = H.current;
    if (!cur) return null;
    cur._stop && cur._stop();
    delete cur._stop;
    H.runs.push(cur);
    H.current = null;
    return cur;
  };
  return 'ok';
})()`;
await evaluate(HOOKS);

/* ---------------- 单次发送 ---------------- */
const sendOnce = async (label) => {
  const n = mockCount + 1;
  const marker = `MOCK-${n}-`;
  const res = await evaluate(`(async () => {
    const out = {};
    const ta = document.querySelector('textarea');
    if (!ta) return { error: 'no-textarea' };
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    set.call(ta, 'VR-PERF 性能测量 ${label}');
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((r) => setTimeout(r, 120));
    const btn = Array.from(document.querySelectorAll('button')).find((b) => /发送|send/i.test(b.getAttribute('aria-label') || ''));
    out.button = btn ? (btn.getAttribute('aria-label') + '|cls=' + String(btn.className).slice(0, 30)) : null;
    if (!btn) return { error: 'no-send-button', values: Array.from(document.querySelectorAll('button')).map((b) => b.getAttribute('aria-label')).filter(Boolean).slice(-8) };
    window.__sendHook.arm(${JSON.stringify(marker)});
    btn.click();
    // 等首帧文字
    const t = performance.now();
    while (performance.now() - t < 10000) {
      if (window.__sendHook.current && window.__sendHook.current.tFirstText != null) break;
      await new Promise((r) => setTimeout(r, 20));
    }
    // 等结束（done 事件或文字含“结尾。”）
    const t2 = performance.now();
    while (performance.now() - t2 < 15000) {
      const cur = window.__sendHook.current;
      if (cur && cur.tDone != null) break;
      if ((document.body.innerText || '').indexOf(${JSON.stringify(marker + 'A')} + '一二三四五六七八九十') >= 0 && (document.body.innerText || '').indexOf('结尾。') >= 0) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    await new Promise((r) => setTimeout(r, 250));
    const cur = window.__sendHook.finish();
    const heap = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1024) : -1;
    return {
      marker: ${JSON.stringify(marker)},
      tClick: cur.tClick, tBridge: cur.tBridge, tFirstChunk: cur.tFirstChunk, tFirstText: cur.tFirstText, tDone: cur.tDone,
      clickToBridge: cur.tBridge != null ? Math.round(cur.tBridge - cur.tClick) : null,
      bridgeToFirstChunk: cur.tFirstChunk != null && cur.tBridge != null ? Math.round(cur.tFirstChunk - cur.tBridge) : null,
      firstChunkToText: cur.tFirstText != null && cur.tFirstChunk != null ? Math.round(cur.tFirstText - cur.tFirstChunk) : null,
      clickToFirstText: cur.tFirstText != null ? Math.round(cur.tFirstText - cur.tClick) : null,
      clickToDone: cur.tDone != null ? Math.round(cur.tDone - cur.tClick) : null,
      firstContent: cur.firstContent, events: cur.events, longtasks: cur.lts.filter((x) => x.dur >= 50), heapKB: heap,
      button: out.button,
      bodyLen: (document.body.innerText || '').length,
    };
  })()`);
  res.server = mockMeta.find((x) => x.n === n) || null;
  log(`send[${label}] marker=${marker} click→bridge=${res.clickToBridge}ms bridge→chunk=${res.bridgeToFirstChunk}ms chunk→text=${res.firstChunkToText}ms click→text=${res.clickToFirstText}ms done=${res.clickToDone}ms longtasks=${res.longtasks?.length ?? '-'} heap=${res.heapKB}KB`);
  return res;
};

const runs = [];
for (let i = 1; i <= 3; i += 1) {
  const r = await sendOnce(`on${i}`);
  runs.push({ phase: 'localBackup-on', i, ...r });
  await sleep(600);
}

/* ---------------- 关「本地保留」再测 3 次 ---------------- */
const lbOff = await evaluate(`(() => {
  localStorage.setItem('chat-demo:local-backup', 'false');
  return { ls: localStorage.getItem('chat-demo:local-backup') };
})()`);
log('localBackup off (ls):', JSON.stringify(lbOff));
await reload();
await evaluate(HOOKS);
// reload 后仍是 last 会话（测试会话），继续发
for (let i = 1; i <= 3; i += 1) {
  const r = await sendOnce(`off${i}`);
  runs.push({ phase: 'localBackup-off', i, ...r });
  await sleep(600);
}
// 恢复本地保留原值
await evaluate(`localStorage.setItem('chat-demo:local-backup', ${JSON.stringify(originalLocalBackup === null ? 'false' : originalLocalBackup)}); true`);

/* ---------------- 清理：恢复供应商 + 删除测试会话 ---------------- */
const cleanup = await evaluate(`(() => {
  const out = {};
  try { window.chatDisplayPrefs.save('provider', ${JSON.stringify(originalProvider)}); localStorage.setItem('chat-demo:provider', ${JSON.stringify(originalProvider === 'deepseek' ? 'deepseek' : originalProvider)}); out.provider = window.chatDisplayPrefs.read('provider',''); } catch (e) { out.providerErr = String(e); }
  try {
    if (${JSON.stringify(originalCustom)}) { window.CustomAndroid.saveConfig(JSON.stringify(${JSON.stringify(originalCustom)})); out.custom = 'restored'; }
    else { window.CustomAndroid.clear(); out.custom = 'cleared'; }
  } catch (e) { out.customErr = String(e); }
  out.localBackup = localStorage.getItem('chat-demo:local-backup');
  return out;
})()`);
log('cleanup settings:', JSON.stringify(cleanup));

if (SESSION_ID) {
  const del = await evaluate(`(async () => {
    const openDb = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const db = await openDb('chat-demo');
    const del = (store) => new Promise((res, rej) => { const tx = db.transaction(store, 'readwrite'); tx.objectStore(store).delete(${JSON.stringify(SESSION_ID)}); tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error); });
    const out = {};
    for (const s of ['sessions', 'sessionSummaries']) { try { out[s] = await del(s); } catch (e) { out[s] = String(e); } }
    db.close();
    const db2 = await openDb('chat-demo');
    const count = (s) => new Promise((res, rej) => { const tx = db2.transaction(s, 'readonly'); const r = tx.objectStore(s).count(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    out.remainingSessions = await count('sessions');
    out.remainingSummaries = await count('sessionSummaries');
    db2.close();
    return out;
  })()`);
  log('delete test session:', JSON.stringify(del));
}
try { adb('reverse', '--remove', `tcp:${MOCK_PORT}`); } catch {}
await reload();

const summary = {
  at: new Date().toISOString(),
  snapshot, setup, providerNow, sessionId: SESSION_ID, runs,
  phases: {
    'localBackup-on': { clickToFirstText: runs.filter((r) => r.phase === 'localBackup-on').map((r) => r.clickToFirstText), clickToFirstTextMedian: median(runs.filter((r) => r.phase === 'localBackup-on').map((r) => r.clickToFirstText)) },
    'localBackup-off': { clickToFirstText: runs.filter((r) => r.phase === 'localBackup-off').map((r) => r.clickToFirstText), clickToFirstTextMedian: median(runs.filter((r) => r.phase === 'localBackup-off').map((r) => r.clickToFirstText)) },
  },
  mockMeta, cleanup,
};
writeFileSync('send-runs.json', JSON.stringify(summary, null, 2));
log('\nSUMMARY', JSON.stringify(summary.phases, null, 2));
server.close();
process.exit(0);
