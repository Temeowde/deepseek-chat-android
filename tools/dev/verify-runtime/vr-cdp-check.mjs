/* 诊断：带超时的 CDP 连接（WebSocket open 最多等 8s），成功后读页面标题与版本。 */
const PORT = 10200;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const fetchJson = async () => {
  for (let i = 0; i < 20; i += 1) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${PORT}/json`, { signal: AbortSignal.timeout(4000) })).json();
      if (Array.isArray(list) && list.some((x) => x.type === 'page')) return list;
    } catch (e) {
      // retry
    }
    await sleep(400);
  }
  throw new Error('no /json');
};

const list = await fetchJson();
const target = list.find((x) => x.type === 'page');
console.log('target:', target.url, target.webSocketDebuggerUrl);
const ws = new WebSocket(target.webSocketDebuggerUrl);
const opened = await new Promise((resolve) => {
  const timer = setTimeout(() => resolve('timeout'), 8000);
  ws.addEventListener('open', () => { clearTimeout(timer); resolve('open'); }, { once: true });
  ws.addEventListener('error', (e) => { clearTimeout(timer); resolve('error:' + (e.message || 'ws error')); }, { once: true });
});
console.log('open result:', opened);
if (opened !== 'open') process.exit(1);
const send = (id, method, params) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve({ timeout: true }), 8000);
  const onMessage = (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id === id) { clearTimeout(timer); ws.removeEventListener('message', onMessage); resolve(msg); }
  };
  ws.addEventListener('message', onMessage);
  ws.send(JSON.stringify({ id, method, params }));
});
const evalRes = await send(1, 'Runtime.evaluate', {
  expression: `(() => ({
    title: document.title,
    version: document.querySelector('meta[name="application-version"]')?.content ?? null,
    script: [...document.scripts].map((s) => s.src).find((x) => /main\\./.test(x)) || null,
    ready: document.readyState,
    bodyTail: document.body ? document.body.innerText.slice(-160) : null,
  }))()`,
  returnByValue: true,
});
console.log(JSON.stringify(evalRes.result?.result?.value ?? evalRes, null, 2));
ws.close();
process.exit(0);
