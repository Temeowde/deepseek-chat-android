/* 探测 4.6.30 下 reload 后 CDP 是否还能用：分别测 Page.reload 与 location.reload，必要时断开重连。 */
const PORT = 10200;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function rawConnect() {
  const list = await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(5000) })).json();
  const target = list.find((x) => x.type === 'page');
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  const opened = await new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), 8000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(true); }, { once: true });
    ws.addEventListener('error', () => { clearTimeout(timer); resolve(false); }, { once: true });
  });
  if (!opened) return null;
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); const r = pending.get(m.id); if (r) { pending.delete(m.id); r(m); } });
  const send = (method, params, timeout = 5000) => new Promise((resolve, reject) => {
    const mid = ++id;
    const timer = setTimeout(() => { pending.delete(mid); reject(new Error(method + ' timeout')); }, timeout);
    pending.set(mid, (m) => { clearTimeout(timer); resolve(m); });
    try { ws.send(JSON.stringify({ id: mid, method, params })); } catch (e) { clearTimeout(timer); reject(e); }
  });
  const evaluate = async (expression, timeout = 5000) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, timeout);
    if (res.result?.exceptionDetails) throw new Error(res.result.exceptionDetails.text || 'eval error');
    return res.result?.result?.value;
  };
  return { ws, send, evaluate, target };
}

let cdp = await rawConnect();
if (!cdp) { console.log('connect fail'); process.exit(1); }
console.log('before:', JSON.stringify(await cdp.evaluate(`({ ta: !!document.querySelector('textarea'), ver: document.querySelector('meta[name="application-version"]')?.content })`)));

// 1) Page.reload
try {
  await cdp.send('Page.enable', {}, 4000);
  await cdp.send('Page.reload', { ignoreCache: false }, 4000);
  console.log('Page.reload sent');
} catch (e) { console.log('Page.reload err', e.message); }
let ok = false;
for (let i = 0; i < 30; i += 1) {
  await sleep(500);
  try {
    const v = await cdp.evaluate(`({ ta: !!document.querySelector('textarea'), ready: document.readyState })`, 3000);
    if (v && v.ta) { ok = true; console.log('Page.reload evaluate OK after', (i + 1) * 500, 'ms', JSON.stringify(v)); break; }
  } catch (e) {
    if (i % 6 === 0) console.log('evaluate still failing:', e.message);
  }
}
if (!ok) {
  console.log('Page.reload path failed; try close+reconnect');
  try { cdp.ws.close(); } catch (e) {}
  await sleep(1200);
  try {
    cdp = await rawConnect();
    console.log('reconnect:', cdp ? 'ok' : 'fail');
    if (cdp) {
      const v = await cdp.evaluate(`({ ta: !!document.querySelector('textarea'), ver: document.querySelector('meta[name="application-version"]')?.content })`, 5000);
      console.log('after reconnect evaluate:', JSON.stringify(v));
    }
  } catch (e) { console.log('reconnect err', e.message); }
} else {
  // 2) location.reload 再验证
  try {
    await cdp.evaluate(`location.reload(); true`, 4000);
    console.log('location.reload sent');
    let ok2 = false;
    for (let i = 0; i < 30; i += 1) {
      await sleep(500);
      try {
        const v = await cdp.evaluate(`({ ta: !!document.querySelector('textarea'), ready: document.readyState })`, 3000);
        if (v && v.ta) { ok2 = true; console.log('location.reload evaluate OK after', (i + 1) * 500, 'ms', JSON.stringify(v)); break; }
      } catch (e) { if (i % 6 === 0) console.log('loc evaluate failing:', e.message); }
    }
    console.log('location.reload result:', ok2 ? 'OK' : 'FAIL');
  } catch (e) { console.log('location.reload err', e.message); }
}
try { cdp.ws.close(); } catch (e) {}
await sleep(1000);
process.exit(0);
