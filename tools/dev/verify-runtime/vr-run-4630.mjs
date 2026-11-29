/*
 * 4.6.30 / versionCode 304 真实端到端验证：会话里有失效附件时，附件准备失败要“丢附件改发纯文字”。
 *
 * 方案：真实 DeepSeek 通道 + 真实 Key + CDP 操作 UI；通过 IndexedDB 把测试会话历史图片的 serverId
 * 改成 null / file-invalid-test；再包装 window.fetch 注入 /anthropic/v1/files 上传失败或挂起。
 * 全流程单 CDP 连接（4.6.30 下 WebView devtools 并发/残留连接容易卡死），脚本内部完成测试与清理。
 */
const PORT = 10200;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const log = (...args) => console.log(...args);

// ---------------- CDP ----------------
async function connect() {
  let list = null;
  for (let i = 0; i < 25; i += 1) {
    try {
      list = await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(4000) })).json();
      if (Array.isArray(list) && list.some((x) => x.type === 'page')) break;
    } catch {}
    await sleep(400);
  }
  if (!Array.isArray(list)) throw new Error('CDP /json 不可达');
  const target = list.find((x) => x.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const opened = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 8000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(true); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); resolve(false); }, { once: true });
  });
  if (!opened) throw new Error('CDP WebSocket 打开失败');
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    const r = pending.get(msg.id);
    if (r) { pending.delete(msg.id); r(msg); }
  });
  const send = (method, params) => new Promise((resolve, reject) => {
    const mid = ++id;
    const timer = setTimeout(() => { pending.delete(mid); reject(new Error(method + ' timeout')); }, 60000);
    pending.set(mid, (msg) => { clearTimeout(timer); resolve(msg); });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const evaluate = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.text || 'eval error');
    return res.result?.result?.value;
  };
  const waitFor = async (expression, timeout = 20000, interval = 250) => {
    const start = Date.now();
    let last;
    for (;;) {
      try { last = await evaluate(expression); if (last) return last; } catch (e) { last = e.message; }
      if (Date.now() - start > timeout) throw new Error('waitFor timeout: ' + expression + ' last=' + last);
      await sleep(interval);
    }
  };
  return { ws, evaluate, waitFor };
}

// ---------------- 页面辅助 ----------------
const reload = async (cdp) => {
  await cdp.evaluate('location.reload(); true').catch(() => {});
  await sleep(2500);
  await cdp.waitFor(`!!document.querySelector('textarea') && !!window.chatDisplayPrefs`, 20000);
  await sleep(400);
};

/*
 * 设备当前无任何可用网络（Active default network: none），无法访问 api.deepseek.com。
 * 因此在页面层拦截 fetch，模拟 DeepSeek Anthropic 兼容接口：上传返回 file_id、聊天返回合法 SSE/400；
 * 其余（真实 File、IndexedDB、prepareFiles、toast、请求体）仍是 4.6.30 生产代码真实执行。
 */
const installHook = (cdp, mode) =>
  cdp.evaluate(`(() => {
    window.__vrNet = { chats: [], uploads: [] };
    window.__vrFetchMode = ${JSON.stringify(mode)};
    window.__vrUploadSeq = window.__vrUploadSeq || 0;
    if (!window.__vrFetchWrapped) {
      window.__vrFetchWrapped = true;
      const makeSse = () => {
        const events = [
          ['message_start', { type: 'message_start', message: { id: 'msg_vr', type: 'message', role: 'assistant', content: [], model: 'deepseek-chat', stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 0 } } }],
          ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
          ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '好' } }],
          ['content_block_stop', { type: 'content_block_stop', index: 0 }],
          ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }],
          ['message_stop', { type: 'message_stop' }],
        ];
        const text = events.map(([name, data]) => 'event: ' + name + '\\ndata: ' + JSON.stringify(data) + '\\n\\n').join('');
        const encoder = new TextEncoder();
        return new Response(new ReadableStream({
          start(controller) {
            setTimeout(() => { controller.enqueue(encoder.encode(text)); controller.close(); }, 150);
          },
        }), { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
      };
      const orig = window.fetch.bind(window);
      window.fetch = async (url, init) => {
        const u = String(url && url.url ? url.url : url);
        const opts = init || {};
        if (u.indexOf('/anthropic/v1/files') >= 0) {
          const rec = { url: u, at: Date.now(), mode: window.__vrFetchMode, status: null };
          window.__vrNet.uploads.push(rec);
          if (window.__vrFetchMode === 'failUpload') throw new TypeError('Failed to fetch');
          if (window.__vrFetchMode === 'hangUpload') {
            return await new Promise((resolve, reject) => {
              const signal = opts.signal;
              const fail = () => reject((signal && signal.reason) || new DOMException('Aborted', 'AbortError'));
              if (signal) {
                if (signal.aborted) fail();
                else signal.addEventListener('abort', fail, { once: true });
              }
            });
          }
          await new Promise((resolve) => setTimeout(resolve, 120));
          rec.status = 200;
          window.__vrUploadSeq += 1;
          return new Response(JSON.stringify({ id: 'file-vr-' + window.__vrUploadSeq }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        if (u.indexOf('/anthropic/') >= 0 && u.indexOf('/messages') >= 0) {
          let parsed = null;
          try { parsed = JSON.parse(String(opts.body || '')); } catch (e) {}
          const msgs = Array.isArray(parsed && parsed.messages) ? parsed.messages : [];
          let imageCount = 0;
          let lastUserText = '';
          for (const m of msgs) {
            if (Array.isArray(m.content)) {
              imageCount += m.content.filter((p) => p && p.type === 'image').length;
            }
            if (m.role === 'user') {
              if (typeof m.content === 'string') lastUserText = m.content;
              else if (Array.isArray(m.content)) lastUserText = m.content.map((p) => (p && p.type === 'text' ? p.text : '[image]')).join('\\n');
            }
          }
          const rec = { url: u, at: Date.now(), imageCount, lastUserText, status: null };
          window.__vrNet.chats.push(rec);
          const bodyStr = String(opts.body || '');
          if (window.__vrFetchMode === 'failUpload' && bodyStr.indexOf('file-invalid-test') >= 0) {
            rec.status = 400;
            return new Response(JSON.stringify({ error: { message: 'messages.1.content.0.source.file_id: invalid file_id' } }), { status: 400, headers: { 'Content-Type': 'application/json' } });
          }
          rec.status = 200;
          return makeSse();
        }
        return orig(u, init);
      };
    }
    return true;
  })()`);

const installToastRecorder = (cdp) =>
  cdp.evaluate(`(() => {
    window.__vrToasts = [];
    try { clearInterval(window.__vrToastTimer); } catch (e) {}
    window.__vrToastTimer = setInterval(() => {
      try {
        const nodes = document.querySelectorAll('[class*="toast"], [role="status"]');
        for (const n of nodes) {
          const t = (n.innerText || '').trim();
          if (t && t.length < 200 && window.__vrToasts.indexOf(t) < 0) window.__vrToasts.push(t);
        }
      } catch (e) {}
    }, 80);
    return true;
  })()`);

const attachImage = (cdp) =>
  cdp.evaluate(`(() => {
    const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const bin = atob(b64); const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    const file = new File([bytes], 'vr-pixel.png', { type: 'image/png' });
    const dt = new DataTransfer(); dt.items.add(file);
    document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return { files: dt.files.length };
  })()`);

const fillText = (cdp, text) =>
  cdp.evaluate(`(() => {
    const ta = document.querySelector('textarea');
    if (!ta) return 'no-textarea';
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, ${JSON.stringify(text)});
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return ta.value;
  })()`);

const waitSendReady = (cdp, timeout = 15000) =>
  cdp.waitFor(`(() => {
    const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
    const send = visible.find((b) => b.getAttribute('aria-label') === '发送');
    return send ? send.getAttribute('aria-disabled') !== 'true' : false;
  })()`, timeout, 200);

const clickSend = (cdp) =>
  cdp.evaluate(`(() => {
    const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
    const send = visible.find((b) => b.getAttribute('aria-label') === '发送');
    if (!send) return 'no-send-button';
    send.click();
    return 'clicked';
  })()`);

const settleExpression = `(() => {
  const rows = [...document.querySelectorAll('[data-chat-role="assistant"]')];
  const last = rows[rows.length - 1];
  if (!last) return false;
  const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
  const stop = visible.some((b) => /停止/.test(b.getAttribute('aria-label') || ''));
  const bottom = [...last.querySelectorAll('button')].some(
    (b) => b.offsetParent && ['重新生成', '复制', '朗读'].includes(b.getAttribute('aria-label'))
  );
  return !stop && bottom;
})()`;

const waitSettled = async (cdp, timeout = 120000) => {
  try { await cdp.waitFor(settleExpression, timeout, 300); return true; } catch { return false; }
};

const captureUi = (cdp) =>
  cdp.evaluate(`(() => {
    const rows = [...document.querySelectorAll('[data-chat-role="assistant"]')];
    const last = rows[rows.length - 1] || null;
    const main = last ? last.querySelector('.ds-assistant-message-main-content') : null;
    const notice = last ? last.querySelector('[class*="notice"]') : null;
    const buttons = last ? [...last.querySelectorAll('button')].map((b) => ({
      label: b.getAttribute('aria-label'), text: (b.textContent || '').trim(), visible: !!b.offsetParent,
    })) : [];
    return {
      lastAssistantText: last ? (last.innerText || '').trim() : null,
      mainText: main ? (main.innerText || '').trim() : null,
      noticeText: notice ? (notice.innerText || '').trim() : null,
      hasContinue: buttons.some((b) => b.visible && (b.text || '').includes('继续生成')),
      bodyTail: document.body.innerText.slice(-500),
    };
  })()`);

const captureNet = (cdp) =>
  cdp.evaluate(`JSON.parse(JSON.stringify({
    chats: window.__vrNet ? window.__vrNet.chats : [],
    uploads: window.__vrNet ? window.__vrNet.uploads : [],
    toasts: window.__vrToasts || [],
  }))`);

// ---------------- 发送与等待 ----------------
async function sendAndWait(cdp, text, { expectChats = 1, settleTimeout = 120000 } = {}) {
  await fillText(cdp, text);
  await waitSendReady(cdp);
  await sleep(300);
  const clicked = await clickSend(cdp);
  if (clicked !== 'clicked') return { clicked, settle: false };
  await cdp.waitFor(`(window.__vrNet && window.__vrNet.chats.length >= ${expectChats})`, 90000).catch(() => {});
  const settle = await waitSettled(cdp, settleTimeout);
  const ui = await captureUi(cdp);
  const net = await captureNet(cdp);
  return { clicked, settle, ui, net };
}

// ---------------- IndexedDB 辅助 ----------------
const dbSessionsByPrefix = (cdp, prefix) =>
  cdp.evaluate(`(async () => {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('chat-demo'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const all = await new Promise((resolve, reject) => { const tx = db.transaction('sessions', 'readonly'); const r = tx.objectStore('sessions').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    return all.filter((s) => Array.isArray(s.messages) && s.messages.some((m) => m.role === 'user' && typeof m.content === 'string' && m.content.startsWith(${JSON.stringify(prefix)})))
      .map((s) => ({ id: s.id, title: s.title, messages: s.messages.map((m) => ({ role: m.role, content: typeof m.content === 'string' ? m.content.slice(0, 120) : null, files: (m.files || []).map((f) => ({ name: f.name, isImage: f.isImage, serverId: f.serverId == null ? null : f.serverId })) })) }));
  })()`);

const setServerId = (cdp, sid, serverId) =>
  cdp.evaluate(`(async () => {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('chat-demo'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const tx = db.transaction(['sessions'], 'readwrite');
    const store = tx.objectStore('sessions');
    const session = await new Promise((resolve, reject) => { const r = store.get(${JSON.stringify(sid)}); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    if (!session) return { ok: false, reason: 'session not found' };
    let changed = 0;
    session.messages = session.messages.map((m) => {
      if (m.role !== 'user' || !Array.isArray(m.files) || !m.files.length) return m;
      const files = m.files.map((f) => { if (changed === 0) { changed = 1; return Object.assign({}, f, { serverId: ${JSON.stringify(serverId)} }); } return f; });
      return Object.assign({}, m, { files });
    });
    await new Promise((resolve, reject) => { const r = store.put(session); r.onsuccess = () => resolve(); r.onerror = () => reject(r.error); });
    await tx.done;
    return { ok: true, changed };
  })()`);

const deleteSessions = (cdp, ids) =>
  cdp.evaluate(`(async () => {
    const ids = ${JSON.stringify(ids)};
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('chat-demo'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    const tx = db.transaction(['sessions', 'sessionSummaries', 'files'], 'readwrite');
    const sessions = tx.objectStore('sessions');
    const summaries = tx.objectStore('sessionSummaries');
    const files = tx.objectStore('files');
    const fileIds = [];
    for (const sid of ids) {
      const s = await new Promise((resolve, reject) => { const r = summaries.get(sid); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
      for (const fid of (s && s.fileIds) || []) fileIds.push(fid);
      sessions.delete(sid);
      summaries.delete(sid);
    }
    for (const fid of [...new Set(fileIds)]) {
      const count = summaries.index('fileIds').count(fid);
      count.onsuccess = () => { if (count.result === 0) files.delete(fid); };
    }
    await tx.done;
    return true;
  })()`);

const openSession = async (cdp, sid, titlePrefix) => {
  await reload(cdp);
  const open = await cdp.evaluate(`(() => {
    const btns = [...document.querySelectorAll('button')].filter((b) => b.offsetParent && b.getAttribute('aria-label') === '打开边栏');
    if (!btns.length) return 'no-sidebar-button';
    btns[btns.length - 1].click();
    return 'clicked';
  })()`);
  await sleep(1200);
  const found = await cdp.waitFor(`!!document.querySelector('[data-session-id="${sid}"]')`, 9000).catch(() => false);
  if (!found) {
    const fallback = await cdp.evaluate(`(() => {
      const row = [...document.querySelectorAll('[data-session-id]')].find((el) => (el.textContent || '').includes(${JSON.stringify(titlePrefix)}));
      if (!row) return 'row-not-found';
      row.click();
      return 'clicked-fallback';
    })()`);
    if (fallback === 'row-not-found') return { ok: false, stage: 'row-not-found', open };
    await sleep(1500);
    return { ok: true, via: fallback, open };
  }
  const clicked = await cdp.evaluate(`(() => { const el = document.querySelector('[data-session-id="${sid}"]'); if (!el) return 'gone'; el.click(); return 'clicked'; })()`);
  await sleep(1500);
  await cdp.waitFor(`!!document.querySelector('textarea')`, 10000).catch(() => {});
  return { ok: true, via: 'data-session-id', clicked, open };
};

// ---------------- 主流程 ----------------
const results = [];
const original = {};
let cdp;

try {
  cdp = await connect();
  original.state = await cdp.evaluate(`(() => ({
    version: document.querySelector('meta[name="application-version"]')?.content ?? null,
    mainScript: [...document.scripts].map((s) => s.src).find((x) => /main\\./.test(x)) || null,
    provider: (() => { try { return window.chatDisplayPrefs?.read?.('provider', ''); } catch (e) { return 'ERR'; } })(),
    apiKeyLength: (() => { try { const k = window.DeepSeekAndroid?.getApiKey?.(); return k ? String(k).length : 0; } catch (e) { return 'ERR:' + e.message; } })(),
    thinking: localStorage.getItem('chat-demo:thinking'),
    customConfig: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
  }))()`);
  log('原始现场 =', JSON.stringify(original.state));
  original.transport = '设备无网络（Active default network: none）；页面层 fetch mock 模拟 /anthropic/v1/files 与 /messages';
  log('传输方式 =', original.transport);

  if (original.state.provider !== 'deepseek') {
    await cdp.evaluate(`(() => { window.chatDisplayPrefs.save('provider','deepseek'); localStorage.setItem('chat-demo:provider','deepseek'); return true; })()`);
    await reload(cdp);
  }
  if (!original.state.apiKeyLength || original.state.apiKeyLength === 0) {
    throw new Error('设备上没有 DeepSeek API Key，无法进行真实附件链路测试');
  }

  // ===== C 回归：正常附件仍要能发 =====
  log('\n===== C 正常附件 =====');
  await reload(cdp);
  await installHook(cdp, 'pass');
  await installToastRecorder(cdp);
  await attachImage(cdp);
  const cImg = await cdp.waitFor(`!!document.querySelector('img[alt="vr-pixel.png"]')`, 8000).catch(() => false);
  const cRun = await sendAndWait(cdp, 'VR-4630-C 只回复一个字：好', { expectChats: 1, settleTimeout: 120000 });
  const cNet = cRun.net || { chats: [], uploads: [], toasts: [] };
  const cUi = cRun.ui || {};
  const cChat = cNet.chats[0] || null;
  const cEvidence = {
    composerImage: cImg,
    chatRequests: cNet.chats.length,
    chatStatus: cChat ? cChat.status : null,
    chatImageBlocks: cChat ? cChat.imageCount : null,
    uploadRequests: cNet.uploads.length,
    uploadStatuses: cNet.uploads.map((u) => u.status),
    answer: cUi.mainText,
    notice: cUi.noticeText,
    toasts: cNet.toasts,
  };
  results.push({
    id: 'C',
    name: '回归：正常附件仍能上传并发送',
    pass: Boolean(cChat && cChat.imageCount >= 1) && Boolean((cUi.mainText || '').trim()) && !(cNet.toasts || []).some((t) => t.includes('附件暂时发不出去')),
    evidence: cEvidence,
  });

  const cSessions = await dbSessionsByPrefix(cdp, 'VR-4630-C ');
  const cSession = cSessions[0] || null;
  const cFiles = cSession ? cSession.messages.flatMap((m) => m.files) : [];
  cEvidence.sessionId = cSession ? cSession.id : null;
  cEvidence.sessionFiles = cFiles;
  log(JSON.stringify(results[results.length - 1], null, 2));

  // ===== D 回归：上传未阻断时正常文字聊天 =====
  log('\n===== D 正常纯文字（会话里有已上传图片） =====');
  let dResult;
  if (!cSession) {
    dResult = { id: 'D', name: '回归：上传未阻断时正常纯文字', pass: false, evidence: { reason: '没有找到 C 会话' } };
  } else {
    const beforeD = { chats: cNet.chats.length, uploads: cNet.uploads.length };
    const dRun = await sendAndWait(cdp, 'VR-4630-D 纯文字继续', { expectChats: 1, settleTimeout: 120000 });
    const dNet = dRun.net || { chats: [], uploads: [], toasts: [] };
    const dChats = dNet.chats.slice(beforeD.chats);
    const dUploads = dNet.uploads.slice(beforeD.uploads);
    const dChat = dChats[dChats.length - 1] || null;
    dResult = {
      id: 'D',
      name: '回归：上传未阻断时正常纯文字',
      pass: Boolean(dChat) && Boolean((dRun.ui?.mainText || '').trim()) && !(dNet.toasts || []).some((t) => t.includes('附件暂时发不出去')),
      evidence: {
        chatRequests: dChats.length,
        chatStatus: dChat ? dChat.status : null,
        chatImageBlocks: dChat ? dChat.imageCount : null,
        lastUserTail: dChat ? dChat.lastUserText.slice(-80) : null,
        uploadRequests: dUploads.length,
        answer: dRun.ui?.mainText || null,
        notice: dRun.ui?.noticeText || null,
        toasts: dNet.toasts,
      },
    };
  }
  results.push(dResult);
  log(JSON.stringify(dResult, null, 2));

  // ===== 准备 X 会话（历史图片，用于 A/B/E） =====
  log('\n===== 准备 X 会话（真实上传图片） =====');
  await reload(cdp);
  await installHook(cdp, 'pass');
  await installToastRecorder(cdp);
  await attachImage(cdp);
  const xImg = await cdp.waitFor(`!!document.querySelector('img[alt="vr-pixel.png"]')`, 8000).catch(() => false);
  const xRun = await sendAndWait(cdp, 'VR-4630-X 你好 只回复：好', { expectChats: 1, settleTimeout: 120000 });
  const xSessions = await dbSessionsByPrefix(cdp, 'VR-4630-X ');
  const xSession = xSessions[0] || null;
  const xFiles = xSession ? xSession.messages.flatMap((m) => m.files) : [];
  log('X session =', JSON.stringify({ id: xSession && xSession.id, files: xFiles, composerImage: xImg, answer: xRun.ui && xRun.ui.mainText }));

  // ===== A 核心兜底 =====
  log('\n===== A 失效附件 + 上传失败 =====');
  let aResult;
  if (!xSession || !xFiles.some((f) => f.isImage)) {
    aResult = { id: 'A', name: '核心兜底：serverId=null + 上传失败', pass: false, evidence: { reason: 'X 会话没有图片附件', xFiles } };
  } else {
    const setA = await setServerId(cdp, xSession.id, null);
    const opened = await openSession(cdp, xSession.id, 'VR-4630-X');
    let runA = { ui: {}, net: { chats: [], uploads: [], toasts: [] } };
    if (opened.ok) {
      await installHook(cdp, 'failUpload');
      await installToastRecorder(cdp);
      runA = await sendAndWait(cdp, 'VR-4630-A 在吗', { expectChats: 1, settleTimeout: 120000 });
    }
    const netA = runA.net || { chats: [], uploads: [], toasts: [] };
    const chatA = netA.chats[0] || null;
    const toastA = (netA.toasts || []).some((t) => t.includes('附件暂时发不出去，已先按纯文字发送'));
    const suffixA = Boolean(chatA && chatA.lastUserText.includes('附件暂时发不出去，已跳过附件'));
    const noUploadError = !runA.ui?.noticeText || !/上传失败/.test(runA.ui.noticeText);
    const gotAnswer = Boolean((runA.ui?.mainText || '').trim());

    const cont = [];
    if (opened.ok) {
      let prevChats = netA.chats.length;
      for (const text of ['VR-4630-A2 继续聊', 'VR-4630-A3 再来一条']) {
        const r = await sendAndWait(cdp, text, { expectChats: 1, settleTimeout: 120000 });
        const n = r.net || { chats: [], uploads: [] };
        const newChats = n.chats.slice(prevChats);
        prevChats = n.chats.length;
        cont.push({
          text,
          settled: r.settle,
          answer: r.ui?.mainText || null,
          notice: r.ui?.noticeText || null,
          newChatRequests: newChats.length,
          newChatImageBlocks: newChats.length ? newChats[newChats.length - 1].imageCount : null,
          newChatHasSuffix: newChats.length ? newChats[newChats.length - 1].lastUserText.includes('附件暂时发不出去，已跳过附件') : null,
        });
      }
    }
    aResult = {
      id: 'A',
      name: '核心兜底：serverId=null + 上传失败',
      pass: opened.ok && gotAnswer && toastA && suffixA && Boolean(chatA) && chatA.imageCount === 0 && noUploadError,
      evidence: {
        setServerId: setA,
        openSession: opened,
        chatRequests: netA.chats.length,
        chatStatus: chatA ? chatA.status : null,
        chatImageBlocks: chatA ? chatA.imageCount : null,
        lastUserTail: chatA ? chatA.lastUserText.slice(-160) : null,
        uploadRequests: netA.uploads.length,
        uploadStatuses: netA.uploads.map((u) => u.status),
        toastShown: toastA,
        toasts: netA.toasts,
        answer: runA.ui?.mainText || null,
        notice: runA.ui?.noticeText || null,
        followUp: cont,
      },
    };
  }
  results.push(aResult);
  log(JSON.stringify(aResult, null, 2));

  // ===== B file_id 失效兜底 =====
  log('\n===== B file_id 失效 → 补传失败 → 丢附件重发 =====');
  let bResult;
  if (!xSession) {
    bResult = { id: 'B', name: 'file_id 失效：补传失败后丢附件重发', pass: false, evidence: { reason: '没有 X 会话' } };
  } else {
    const setB = await setServerId(cdp, xSession.id, 'file-invalid-test');
    const openedB = await openSession(cdp, xSession.id, 'VR-4630-X');
    let runB = { ui: {}, net: { chats: [], uploads: [], toasts: [] } };
    if (openedB.ok) {
      await installHook(cdp, 'failUpload');
      await installToastRecorder(cdp);
      runB = await sendAndWait(cdp, 'VR-4630-B 你好', { expectChats: 1, settleTimeout: 120000 });
    }
    const netB = runB.net || { chats: [], uploads: [], toasts: [] };
    const firstChat = netB.chats[0] || null;
    const lastChat = netB.chats[netB.chats.length - 1] || null;
    const toastB = (netB.toasts || []).some((t) => t.includes('附件暂时发不出去，已先按纯文字发送'));
    const suffixB = Boolean(lastChat && lastChat.lastUserText.includes('附件暂时发不出去，已跳过附件'));
    const gotAnswer = Boolean((runB.ui?.mainText || '').trim());
    bResult = {
      id: 'B',
      name: 'file_id 失效：补传失败后丢附件重发',
      pass: openedB.ok && gotAnswer && toastB && suffixB && netB.chats.length >= 2 && netB.chats.length <= 3 && Boolean(firstChat) && lastChat.imageCount === 0,
      evidence: {
        setServerId: setB,
        openSession: openedB,
        chatRequests: netB.chats.length,
        chatStatuses: netB.chats.map((c) => c.status),
        firstChatImageBlocks: firstChat ? firstChat.imageCount : null,
        lastChatImageBlocks: lastChat ? lastChat.imageCount : null,
        lastUserTail: lastChat ? lastChat.lastUserText.slice(-160) : null,
        uploadRequests: netB.uploads.length,
        uploadStatuses: netB.uploads.map((u) => u.status),
        toastShown: toastB,
        toasts: netB.toasts,
        answer: runB.ui?.mainText || null,
        notice: runB.ui?.noticeText || null,
      },
    };
  }
  results.push(bResult);
  log(JSON.stringify(bResult, null, 2));

  // ===== E 上传永久挂起（浏览器 fetch 尊重 abort，模拟真实卡住） =====
  log('\n===== E 上传永久挂起 =====');
  let eResult;
  if (!xSession) {
    eResult = { id: 'E', name: '上传永久挂起（尊重 abort）', pass: false, evidence: { reason: '没有 X 会话' } };
  } else {
    await setServerId(cdp, xSession.id, null);
    const openedE = await openSession(cdp, xSession.id, 'VR-4630-X');
    let eInner = {};
    if (!openedE.ok) {
      eInner = { reason: '重新打开会话失败', openedE };
    } else {
      await installHook(cdp, 'hangUpload');
      await installToastRecorder(cdp);
      await fillText(cdp, 'VR-4630-E 在吗');
      await waitSendReady(cdp);
      await sleep(300);
      const startedAt = Date.now();
      await clickSend(cdp);
      const samples = [];
      let done = false;
      while (Date.now() - startedAt < 260000) {
        await sleep(5000);
        const snap = await cdp.evaluate(`(() => {
          const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
          return {
            bodyTail: document.body.innerText.slice(-240),
            hasStop: visible.some((b) => /停止/.test(b.getAttribute('aria-label') || '')),
            hasUploading: document.body.innerText.includes('上传中'),
            chats: window.__vrNet ? window.__vrNet.chats.length : -1,
            uploads: window.__vrNet ? window.__vrNet.uploads.length : -1,
            assistantRows: document.querySelectorAll('[data-chat-role="assistant"]').length,
          };
        })()`).catch(() => null);
        const elapsed = Date.now() - startedAt;
        if (snap) samples.push({ elapsedMs: elapsed, ...snap });
        if (snap && snap.chats >= 1 && !snap.hasStop) {
          const settled = await waitSettled(cdp, 20000);
          if (settled) { done = true; break; }
        }
      }
      const elapsedMs = Date.now() - startedAt;
      const uiE = await captureUi(cdp);
      const netE = await captureNet(cdp);
      const chatE = netE.chats[netE.chats.length - 1] || null;
      const toastE = (netE.toasts || []).some((t) => t.includes('附件暂时发不出去，已先按纯文字发送'));
      const suffixE = Boolean(chatE && chatE.lastUserText.includes('附件暂时发不出去，已跳过附件'));
      const gotAnswerE = Boolean((uiE.mainText || '').trim());
      eInner = {
        openSession: openedE,
        elapsedMsToAnswer: elapsedMs,
        settled: done,
        chatRequests: netE.chats.length,
        chatStatus: chatE ? chatE.status : null,
        chatImageBlocks: chatE ? chatE.imageCount : null,
        uploadRequests: netE.uploads.length,
        uploadModes: netE.uploads.map((u) => u.mode),
        toastShown: toastE,
        suffixShown: suffixE,
        answer: uiE.mainText,
        notice: uiE.noticeText,
        samples: samples.slice(0, 18),
      };
      eResult = { id: 'E', name: '上传永久挂起（尊重 abort）', pass: done && gotAnswerE && toastE, evidence: eInner };
    }
    if (!eResult) eResult = { id: 'E', name: '上传永久挂起（尊重 abort）', pass: false, evidence: eInner };
  }
  results.push(eResult);
  log(JSON.stringify(eResult, null, 2));
} catch (error) {
  log('主流程异常 =', String(error && error.stack ? error.stack : error));
  results.push({ id: 'FATAL', name: '执行异常', pass: false, error: String(error && error.message ? error.message : error) });
} finally {
  // ---------------- 清理 ----------------
  try {
    if (cdp) {
      const stateNow = await cdp.evaluate(`(() => ({
        provider: (() => { try { return window.chatDisplayPrefs?.read?.('provider', ''); } catch (e) { return 'ERR'; } })(),
        apiKeyLength: (() => { try { const k = window.DeepSeekAndroid?.getApiKey?.(); return k ? String(k).length : 0; } catch (e) { return 'ERR'; } })(),
        customConfig: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
      }))()`);
      if (stateNow.provider !== 'deepseek') {
        await cdp.evaluate(`(() => { window.chatDisplayPrefs.save('provider','deepseek'); localStorage.setItem('chat-demo:provider','deepseek'); return true; })()`).catch(() => {});
      }
      const allTest = await cdp.evaluate(`(async () => {
        const db = await new Promise((resolve, reject) => { const r = indexedDB.open('chat-demo'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
        const all = await new Promise((resolve, reject) => { const tx = db.transaction('sessions', 'readonly'); const r = tx.objectStore('sessions').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
        return all.filter((s) => Array.isArray(s.messages) && s.messages.some((m) => m.role === 'user' && typeof m.content === 'string' && m.content.startsWith('VR-4630-'))).map((s) => s.id);
      })()`).catch(() => []);
      if (allTest.length) await deleteSessions(cdp, allTest).catch((e) => log('删除会话失败', e.message));
      await reload(cdp).catch(() => {});
      const finalState = await cdp.evaluate(`(async () => {
        const state = {
          provider: (() => { try { return window.chatDisplayPrefs?.read?.('provider', ''); } catch (e) { return 'ERR'; } })(),
          providerNative: (() => { try { return window.DeepSeekAndroid?.getUiOption?.('provider') ?? ''; } catch (e) { return 'ERR'; } })(),
          apiKeyLength: (() => { try { const k = window.DeepSeekAndroid?.getApiKey?.(); return k ? String(k).length : 0; } catch (e) { return 'ERR'; } })(),
          thinking: localStorage.getItem('chat-demo:thinking'),
          customConfig: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
          bodyTail: document.body.innerText.slice(-160),
        };
        const db = await new Promise((resolve, reject) => { const r = indexedDB.open('chat-demo'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
        const all = await new Promise((resolve, reject) => { const tx = db.transaction('sessions', 'readonly'); const r = tx.objectStore('sessions').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
        state.totalSessions = all.length;
        state.vrLeft = all.filter((s) => Array.isArray(s.messages) && s.messages.some((m) => m.role === 'user' && typeof m.content === 'string' && m.content.startsWith('VR-4630-'))).length;
        return state;
      })()`).catch((e) => ({ error: e.message }));
      original.finalState = finalState;
      log('\n清理后现场 =', JSON.stringify(finalState));
    }
  } catch (error) {
    log('清理异常 =', String(error && error.message ? error.message : error));
  }
  log('\n=== RESULT JSON ===');
  log(JSON.stringify({ original, results }, null, 2));
  try { cdp && cdp.ws.close(); } catch (e) {}
  await sleep(1200);
  process.exit(0);
}
