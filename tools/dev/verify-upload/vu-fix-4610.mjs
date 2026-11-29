/*
 * 4.6.10 / versionCode 283 上传修复复验（A/B/C/D/E/H4/H5/文案矩阵）。
 * F（无 Key 点重试）、H1-H3 已在 4.6.10 上通过（见 fix-468b-result.json）。
 * Key 只在本进程内改，finally 还原并 SHA-256 校验。
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ensureForward, injectFiles, readComposer, readSendButton, readToasts, screenshot, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const FIX = '/sdcard/Download/vr-fixtures';
const FAKE_KEY = 'sk-invalid-upload-test';
const result = { version: null };
let realKey = null;
let realKeyHash = null;
const requests = [];
const statuses = [];
const intercepted = [];
let synthetic = null;

const snapshot = (cdp) =>
  cdp.evaluate(`(() => ({
    version: document.querySelector('meta[name="application-version"]')?.content ?? null,
    mainScript: [...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null,
    provider: window.chatDisplayPrefs?.read?.('provider', ''),
    keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length,
    custom: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
    textarea: !!document.querySelector('textarea'),
    body: (document.body.innerText || '').slice(0, 120),
  }))()`);

const pollToasts = async (cdp, { timeout = 3000 } = {}) => {
  const seen = new Set();
  const started = Date.now();
  while (Date.now() - started < timeout) {
    (await readToasts(cdp)).forEach((item) => seen.add(item));
    if (seen.size) return [...seen];
    await sleep(100);
  }
  return [...seen];
};

const findFailedCard = async (cdp, { timeout = 20000 } = {}) => {
  const started = Date.now();
  for (;;) {
    const composer = await readComposer(cdp);
    const failed = composer.images.find((i) => i.staticLabel || (i.retryLabel && i.retryLabel !== '删除'));
    if (failed) return failed;
    if (Date.now() - started > timeout) return null;
    await sleep(120);
  }
};

const clearComposer = async (cdp) => {
  await cdp.evaluate(`(() => { const root = document.querySelector('[data-chat-composer]') || document.body; [...root.querySelectorAll('button[aria-label="删除"]')].forEach((b) => b.click()); return true; })()`);
  await sleep(350);
};

const injectByDataTransfer = (cdp, { name, type, content = '' }) =>
  cdp.evaluate(`(() => {
    const el = document.querySelectorAll('input[type=file]')[2];
    const file = new File([${JSON.stringify(content)}], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} });
    const dt = new DataTransfer();
    dt.items.add(file);
    el.files = dt.files;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { name: file.name, size: file.size };
  })()`);

const installFetchPatch = (cdp, mode) =>
  cdp.evaluate(`(() => {
    if (!window.__vuOrigFetch) window.__vuOrigFetch = window.fetch;
    window.__vuFetchLog = [];
    const original = window.__vuOrigFetch;
    let first = true;
    window.fetch = function (...args) {
      const url = typeof args[0] === 'string' ? args[0] : (args[0] && args[0].url) || '';
      const isFiles = url.includes('/anthropic/v1/files');
      if (isFiles) window.__vuFetchLog.push({ url: url.replace('https://api.deepseek.com', ''), t: Date.now() });
      if (isFiles && ${JSON.stringify(mode)} === 'rejectFirst' && first) { first = false; return Promise.reject(new TypeError('Failed to fetch')); }
      if (isFiles && ${JSON.stringify(mode)} === 'hang') return new Promise(() => {});
      return original.apply(this, args);
    };
    return true;
  })()`);
const removeFetchPatch = (cdp) => cdp.evaluate(`(() => { if (window.__vuOrigFetch) { window.fetch = window.__vuOrigFetch; delete window.__vuOrigFetch; } return true; })()`);
const fetchLog = (cdp) => cdp.evaluate('window.__vuFetchLog || []');

const clickSend = (cdp) =>
  cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.getAttribute('aria-label') || '') === '发送');
    if (!b) return 'no-send';
    b.click();
    return 'clicked';
  })()`);
const typeText = (cdp, text) =>
  cdp.evaluate(`(() => {
    const ta = document.querySelector('textarea');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, ${JSON.stringify(text)});
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return ta.value;
  })()`);

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
await cdp.send('Network.enable');
let currentId = null;
cdp.on('Network.requestWillBeSent', (params) => {
  const url = params.request?.url ?? '';
  if (!/deepseek\.com/.test(url)) return;
  currentId = params.requestId;
  requests.push({ url: url.replace('https://api.deepseek.com', ''), method: params.request?.method, t: Date.now(), id: params.requestId });
});
cdp.on('Network.responseReceived', (params) => {
  if (!/deepseek\.com/.test(params.response?.url ?? '')) return;
  statuses.push({ url: (params.response.url || '').replace('https://api.deepseek.com', ''), status: params.response?.status, t: Date.now() });
});
cdp.on('Fetch.requestPaused', (params) => {
  const { requestId, request } = params;
  const cfg = synthetic;
  if (!cfg) {
    cdp.send('Fetch.continueRequest', { requestId }).catch(() => {});
    return;
  }
  if (request.method === 'OPTIONS') {
    cdp.send('Fetch.fulfillRequest', {
      requestId,
      responseCode: 204,
      responseHeaders: [
        { name: 'Access-Control-Allow-Origin', value: '*' },
        { name: 'Access-Control-Allow-Headers', value: '*' },
        { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
      ],
    }).catch(() => {});
    return;
  }
  intercepted.push({ status: cfg.status, t: Date.now() });
  void (async () => {
    try {
      await cdp.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: cfg.status,
        responseHeaders: [
          { name: 'Content-Type', value: 'application/json' },
          { name: 'Access-Control-Allow-Origin', value: '*' },
          { name: 'Access-Control-Allow-Headers', value: '*' },
          { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
        ],
        body: Buffer.from(JSON.stringify({ type: 'error', error: { type: 'synthetic', message: cfg.message } })).toString('base64'),
      });
    } catch {}
  })();
});

try {
  result.before = await snapshot(cdp);
  result.version = result.before.version;
  realKey = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '')`);
  realKeyHash = createHash('sha256').update(realKey).digest('hex');
  result.realKeyLen = realKey.length;
  await cdp.evaluate(`window.DeepSeekAndroid.setApiKey('${FAKE_KEY}')`);
  await cdp.reload();
  await sleep(1000);

  // A 假 Key 真 401
  requests.length = 0; statuses.length = 0;
  await injectFiles(cdp, [`${FIX}/vr-tiny-9.png`], { inputIndex: 2 });
  const aCard = await findFailedCard(cdp);
  await sleep(300);
  result.A = {
    card: aCard,
    elapsedDetail: null,
    filesRequests: requests.filter((x) => /\/files/.test(x.url)).length,
    statuses: statuses.filter((x) => /\/files/.test(x.url)).map((x) => x.status),
    toasts: await readToasts(cdp),
  };
  await screenshot(cdp, join(OUT, 'screenshots', 'A3-fakekey-401-4610.png'));

  // B 网络类错误自动重试
  await clearComposer(cdp);
  requests.length = 0; statuses.length = 0;
  await installFetchPatch(cdp, 'rejectFirst');
  await injectFiles(cdp, [`${FIX}/vr-tiny-10.png`], { inputIndex: 2 });
  const bCard = await findFailedCard(cdp);
  await sleep(300);
  result.B = { card: bCard, fetchAttempts: await fetchLog(cdp), filesRequests: requests.filter((x) => /\/files/.test(x.url)).length };
  await removeFetchPatch(cdp);
  await clearComposer(cdp);

  // C 0 字节 DataTransfer
  const cInject = await injectByDataTransfer(cdp, { name: 'vr-zero-dt.png', type: 'image/png', content: '' });
  result.C = { inject: cInject, toasts: await pollToasts(cdp, { timeout: 2500 }), composer: await readComposer(cdp) };

  // D SVG DataTransfer
  const dInject = await injectByDataTransfer(cdp, { name: 'vr-bad.svg', type: 'image/svg+xml', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' });
  result.D = { inject: dInject, toasts: await pollToasts(cdp, { timeout: 2500 }), composer: await readComposer(cdp) };

  // E 上传未完成点发送
  await clearComposer(cdp);
  requests.length = 0;
  await installFetchPatch(cdp, 'hang');
  await injectFiles(cdp, [`${FIX}/vr-tiny.png?x=1`.replace('?x=1', '')], { inputIndex: 2 });
  await sleep(600);
  await typeText(cdp, 'VR 上传中点发送测试');
  const eSend = await clickSend(cdp);
  await sleep(800);
  result.E = {
    sendClick: eSend,
    composer: await readComposer(cdp),
    toasts: await readToasts(cdp),
    messagesRequests: requests.filter((x) => /\/messages/.test(x.url)).length,
    send: await readSendButton(cdp),
  };
  await removeFetchPatch(cdp);
  await clearComposer(cdp);

  // H4/H5：真实 file input + 合成 401
  synthetic = { status: 401, message: 'Authentication Fails, Your api key: ****test is invalid', delayMs: 60 };
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*anthropic/v1/files*', requestStage: 'Request' }] });
  for (const item of [
    { id: 'H4', name: '超长中文+emoji 文件名 .png', path: `${FIX}/vr-超长中文文件名-附件上传失败复现测试-一二三四五六七八九十😀😀😀😀.png` },
    { id: 'H5', name: '30MB 随机内容 .png', path: `${FIX}/vr-30mb.png` },
  ]) {
    await clearComposer(cdp);
    intercepted.length = 0;
    await injectFiles(cdp, [item.path], { inputIndex: 2 });
    const card = await findFailedCard(cdp);
    await sleep(400);
    result[item.id] = { name: item.name, card, intercepted: intercepted.length };
  }

  // 文案矩阵
  const matrix = [
    { status: 402, message: 'Insufficient Balance' },
    { status: 408, message: 'Request Timeout' },
    { status: 413, message: 'Request Entity Too Large' },
    { status: 429, message: 'Rate limit reached for requests' },
    { status: 503, message: 'Service Unavailable' },
    { status: 400, message: 'You have uploaded an unsupported image. Please ensure the image is valid.' },
    { status: 400, message: 'User file count limit exceeded, current limit 1000' },
  ];
  result.matrix = [];
  for (const item of matrix) {
    await clearComposer(cdp);
    intercepted.length = 0;
    synthetic = { status: item.status, message: item.message, delayMs: 60 };
    await injectFiles(cdp, [`${FIX}/vr-tiny.png`], { inputIndex: 2 });
    const card = await findFailedCard(cdp);
    await sleep(350);
    result.matrix.push({ status: item.status, card, toasts: await readToasts(cdp), intercepted: intercepted.length });
  }
  synthetic = null;
  await cdp.send('Fetch.disable').catch(() => {});
  await clearComposer(cdp);
  result.console = cdp.consoleLines.slice(-20);
} finally {
  try {
    await cdp.send('Fetch.disable').catch(() => {});
    if (realKey !== null) {
      await cdp.evaluate(`window.DeepSeekAndroid.setApiKey(${JSON.stringify(realKey)})`);
      await sleep(200);
      await cdp.reload();
      await sleep(1000);
      const digest = await cdp.evaluate(`(async () => {
        const key = String(window.DeepSeekAndroid?.getApiKey?.() ?? '');
        const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
        return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
      })()`);
      result.realKeyRestored = digest === realKeyHash;
      result.afterRestore = await snapshot(cdp);
      result.sessionCount = await cdp.evaluate(`(async () => {
        const open = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        const db = await open('chat-demo');
        const count = await new Promise((res, rej) => { const tx = db.transaction('sessionSummaries', 'readonly'); const rq = tx.objectStore('sessionSummaries').count(); rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error); });
        db.close();
        return count;
      })()`);
      result.finalBody = await cdp.evaluate('(document.body.innerText || "").slice(0, 120)');
    }
  } catch (error) {
    result.restoreError = String(error && error.message);
  }
  cdp.close();
}

writeFileSync(join(OUT, 'fix-4610-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
