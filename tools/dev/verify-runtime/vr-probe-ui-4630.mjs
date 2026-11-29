/* UI 探测（4.6.30）：状态、发一条带图消息、刷新后侧边栏找到并重新打开该会话。单个 CDP 客户端，避免并发。 */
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
  if (!opened) throw new Error('ws not open');
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    const r = pending.get(msg.id);
    if (r) { pending.delete(msg.id); r(msg); }
  });
  const send = (method, params) => new Promise((resolve, reject) => {
    const mid = ++id;
    const timer = setTimeout(() => { pending.delete(mid); reject(new Error(method + ' timeout')); }, 30000);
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

const cdp = await connect();
const state = await cdp.evaluate(`(() => ({
  version: document.querySelector('meta[name="application-version"]')?.content ?? null,
  provider: (() => { try { return window.chatDisplayPrefs?.read?.('provider',''); } catch(e){ return 'ERR'; } })(),
  apiKeyLength: (() => { try { const k=window.DeepSeekAndroid?.getApiKey?.(); return k ? String(k).length : 0; } catch(e){ return 'ERR:'+e.message; } })(),
  thinking: localStorage.getItem('chat-demo:thinking'),
  customConfig: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch(e){ return 'ERR'; } })(),
}))()`);
console.log('STATE', JSON.stringify(state));

// 刷新到首页
await cdp.evaluate('location.reload()').catch(() => {});
await sleep(2500);
await cdp.waitFor(`!!document.querySelector('textarea')`);
await sleep(400);

// 注入小 PNG
const attach = await cdp.evaluate(`(() => {
  const b64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const bin = atob(b64); const bytes = new Uint8Array(bin.length);
  for (let i=0;i<bin.length;i+=1) bytes[i]=bin.charCodeAt(i);
  const file = new File([bytes], 'vr-probe.png', { type: 'image/png' });
  const dt = new DataTransfer(); dt.items.add(file);
  document.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
  return { types: [...dt.types], files: dt.files.length };
})()`);
console.log('ATTACH', JSON.stringify(attach));
await sleep(500);
const img = await cdp.evaluate(`!!document.querySelector('img[alt="vr-probe.png"]')`);
console.log('IMG_IN_COMPOSER', img);

// 填字并发送
await cdp.evaluate(`(() => {
  const ta = document.querySelector('textarea');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set;
  setter.call(ta, 'VR-PROBE-4630 只回复一个字：好');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return ta.value;
})()`);
await sleep(400);
const sendReady = await cdp.waitFor(`(() => {
  const visible=[...document.querySelectorAll('button')].filter(b=>b.offsetParent);
  const b=visible.find(x=>x.getAttribute('aria-label')==='发送');
  return b ? b.getAttribute('aria-disabled') !== 'true' : false;
})()`, 15000);
console.log('SEND_READY', sendReady);
await cdp.evaluate(`(() => {
  const visible=[...document.querySelectorAll('button')].filter(b=>b.offsetParent);
  const b=visible.find(x=>x.getAttribute('aria-label')==='发送'); b.click(); return true;
})()`);
await sleep(1000);
// 等回复结束（底部操作出现）
await cdp.waitFor(`(() => {
  const rows=[...document.querySelectorAll('[data-chat-role="assistant"]')];
  const last=rows[rows.length-1];
  if(!last) return false;
  const visible=[...document.querySelectorAll('button')].filter(b=>b.offsetParent);
  const stop=visible.some(b=>/停止/.test(b.getAttribute('aria-label')||''));
  const bottom=[...last.querySelectorAll('button')].some(b=>b.offsetParent && ['重新生成','复制','朗读'].includes(b.getAttribute('aria-label')));
  return !stop && bottom;
})()`, 90000, 400).catch((e) => console.log('SETTLE_ERR', e.message));
await sleep(500);
const after = await cdp.evaluate(`(() => {
  const rows=[...document.querySelectorAll('[data-chat-role="assistant"]')];
  const last=rows[rows.length-1];
  return { bodyTail: document.body.innerText.slice(-500), lastAssistant: last ? last.innerText.slice(0,300) : null };
})()`);
console.log('AFTER', JSON.stringify(after));

// 读 IndexedDB 找会话 id 与消息里的图片
const dbInfo = await cdp.evaluate(`(async () => {
  const db = await new Promise((resolve,reject)=>{ const r=indexedDB.open('chat-demo'); r.onsuccess=()=>resolve(r.result); r.onerror=()=>reject(r.error); });
  const all = await new Promise((resolve,reject)=>{ const tx=db.transaction('sessions','readonly'); const rq=tx.objectStore('sessions').getAll(); rq.onsuccess=()=>resolve(rq.result); rq.onerror=()=>reject(rq.error); });
  const target = all.find((s)=>Array.isArray(s.messages) && s.messages.some((m)=>m.role==='user' && String(m.content||'').startsWith('VR-PROBE-4630')));
  if (!target) return { found:false };
  const user = target.messages.find((m)=>m.role==='user' && String(m.content||'').startsWith('VR-PROBE-4630'));
  return { found:true, id: target.id, title: target.title, userContent: user.content, files: (user.files||[]).map((f)=>({ id:f.id, name:f.name, isImage:f.isImage, serverId:f.serverId ?? null, mimeType:f.mimeType })) };
})()`);
console.log('DB', JSON.stringify(dbInfo, null, 2));

// 刷新后从侧边栏打开
await cdp.evaluate('location.reload()').catch(() => {});
await sleep(2500);
await cdp.waitFor(`!!document.querySelector('textarea')`);
await sleep(500);
const openSidebar = await cdp.evaluate(`(() => {
  const btns=[...document.querySelectorAll('button')].filter(b=>b.offsetParent && b.getAttribute('aria-label')==='打开边栏');
  if(!btns.length) return 'none';
  btns[btns.length-1].click(); return 'clicked';
})()`);
console.log('OPEN_SIDEBAR', openSidebar);
await sleep(1200);
const sidebar = await cdp.evaluate(`(() => {
  const text = document.body.innerText;
  const buttons=[...document.querySelectorAll('button')].filter(b=>b.offsetParent).map(b=>({ text:(b.textContent||'').trim().slice(0,60), cls: typeof b.className==='string'?b.className.slice(0,60):'', aria:b.getAttribute('aria-label') })).slice(0,60);
  return { textTail: text.slice(0,1200), buttons };
})()`);
console.log('SIDEBAR', JSON.stringify(sidebar, null, 2));
const clickSession = await cdp.evaluate(`(() => {
  const target = [...document.querySelectorAll('button,div,a,li')].find((el)=>el.offsetParent && (el.textContent||'').includes('VR-PROBE-4630'));
  if(!target) return 'not-found';
  const btn = target.closest('button') || target;
  btn.click();
  return 'clicked:' + (btn.textContent||'').slice(0,40);
})()`);
console.log('CLICK_SESSION', clickSession);
await sleep(1500);
const afterOpen = await cdp.evaluate(`(() => ({ bodyTail: document.body.innerText.slice(-500), images: [...document.querySelectorAll('img')].map(i=>i.alt).filter(Boolean).slice(0,10) }))()`);
console.log('AFTER_OPEN', JSON.stringify(afterOpen));

cdp.ws.close();
process.exit(0);
