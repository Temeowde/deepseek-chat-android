/* 调试 C 阶段：附件加入后 composer 状态、发送按钮标签/可用性、上传请求情况。 */
const PORT = 10200;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function connect() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(5000) })).json();
  const target = list.find((x) => x.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const opened = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 8000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(true); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); resolve(false); }, { once: true });
  });
  if (!opened) throw new Error('ws fail');
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); const r = pending.get(m.id); if (r) { pending.delete(m.id); r(m); } });
  const send = (method, params) => new Promise((resolve, reject) => {
    const mid = ++id; const timer = setTimeout(() => { pending.delete(mid); reject(new Error(method + ' timeout')); }, 20000);
    pending.set(mid, (m) => { clearTimeout(timer); resolve(m); });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const evaluate = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.text || 'eval error');
    return res.result?.result?.value;
  };
  return { ws, evaluate };
}
const cdp = await connect();
console.log('connected');
await cdp.evaluate(`(() => {
  window.__vrNet = { chats: [], uploads: [] };
  window.__vrFetchWrapped = true;
  const orig = window.fetch.bind(window);
  window.fetch = async (url, init) => {
    const u = String(url && url.url ? url.url : url);
    const opts = init || {};
    if (u.indexOf('/anthropic/v1/files') >= 0) {
      const rec = { url: u, at: Date.now(), status: null };
      window.__vrNet.uploads.push(rec);
      try { const res = await orig(u, init); rec.status = res.status; return res; } catch (e) { rec.error = String(e && e.message ? e.message : e); throw e; }
    }
    return orig(u, init);
  };
  window.__vrToasts = [];
  window.__vrToastTimer = setInterval(() => {
    for (const n of document.querySelectorAll('[class*="toast"], [role="status"]')) {
      const t = (n.innerText || '').trim();
      if (t && window.__vrToasts.indexOf(t) < 0) window.__vrToasts.push(t);
    }
  }, 80);
  return true;
})()`);
await cdp.evaluate(`(() => {
  const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const bin = atob(b64); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  const file = new File([bytes], 'vr-pixel.png', { type: 'image/png' });
  const dt = new DataTransfer(); dt.items.add(file);
  document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  return true;
})()`);
for (let i = 0; i < 20; i += 1) {
  await sleep(700);
  const s = await cdp.evaluate(`(() => {
    const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
    return {
      img: !!document.querySelector('img[alt="vr-pixel.png"]'),
      toast: window.__vrToasts.slice(-4),
      uploads: (window.__vrNet?.uploads || []).map((u) => ({ status: u.status, error: u.error || null })),
      buttons: visible.map((b) => ({ aria: b.getAttribute('aria-label'), disabled: b.getAttribute('aria-disabled'), text: (b.textContent || '').trim().slice(0, 12) })).slice(0, 14),
      bodyTail: document.body.innerText.slice(-320),
    };
  })()`);
  console.log('sample', i, JSON.stringify(s));
  if (s.img && s.buttons.some((b) => b.aria === '发送')) break;
}
// 尝试输入文字再看发送按钮
await cdp.evaluate(`(() => {
  const ta = document.querySelector('textarea');
  if (!ta) return 'no ta';
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, 'VR-DEBUG-C 你好');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return ta.value;
})()`);
await sleep(1000);
const s2 = await cdp.evaluate(`(() => {
  const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
  return {
    img: !!document.querySelector('img[alt="vr-pixel.png"]'),
    buttons: visible.map((b) => ({ aria: b.getAttribute('aria-label'), disabled: b.getAttribute('aria-disabled'), text: (b.textContent || '').trim().slice(0, 14) })),
    bodyTail: document.body.innerText.slice(-400),
    toasts: window.__vrToasts.slice(-6),
  };
})()`);
console.log('after typing', JSON.stringify(s2, null, 2));
try { cdp.ws.close(); } catch (e) {}
await sleep(1200);
process.exit(0);
