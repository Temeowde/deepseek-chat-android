/*
 * 4.6.8 / versionCode 281 上传修复专项验证。
 *
 * 覆盖：
 *  A 假 Key（真请求 api.deepseek.com 401）→ 卡片文案 / 重试图标 / /files 请求次数（期望自动重试 2 次）
 *  B 网络类错误自动重试：包一层 fetch，第一次 /files 直接 reject，之后放行 → 期望自动再试一次
 *  C 0 字节文件（DataTransfer 构造）→ 选择阶段拦下，不入上传队列
 *  D SVG 图片 → 选择阶段拦下
 *  E 上传未完成点发送 → toast 提示（不再静默）
 *  F 无 Key 点重试 → toast 需要 Key，且不发上传请求（通过设置页删除 Key，不刷新页面）
 *  E2/H 边界文件（0 字节真实文件 / 65MB / 无扩展名 / 超长中文 emoji 名 / 30MB）+ 合成状态码文案矩阵
 *  G 回归：自定义供应商图片内联发送（local mock，无真实外网）
 *
 * Key 只在本进程内改：开始读真实 Key，finally 用 setApiKey 还原并 SHA-256 校验；不打印、不落盘。
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ensureForward, injectFiles, readComposer, readSendButton, readToasts, screenshot, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const FIX = '/sdcard/Download/vr-fixtures';
const MOCK = 'http://127.0.0.1:11434';
const FAKE_KEY = 'sk-invalid-upload-test';
const result = { version: null, cases: [], matrix: [], boundary: [], regression: {} };

let realKey = null;
let realKeyHash = null;
const requests = [];
let synthetic = null;
let intercepted = [];

const resetRequests = () => {
  requests.length = 0;
  intercepted = [];
};

const toast = async (cdp, { ms = 3000 } = {}) => {
  const seen = new Set();
  const started = Date.now();
  while (Date.now() - started < ms) {
    const list = await readToasts(cdp);
    list.forEach((item) => seen.add(item));
    if (seen.size > 0 && Date.now() - started > 700) break;
    await sleep(120);
  }
  return [...seen];
};

const cardOf = async (cdp) => {
  const composer = await readComposer(cdp);
  return { images: composer.images, cards: composer.cards };
};

const waitFailed = async (cdp, { timeout = 25000 } = {}) => {
  const started = Date.now();
  for (;;) {
    const composer = await readComposer(cdp);
    const failed = composer.images.find((i) => i.staticLabel || (i.retryLabel && i.retryLabel !== '删除'));
    if (failed) return { card: failed, elapsed: Date.now() - started, composer };
    if (Date.now() - started > timeout) return { timeout: true, composer, elapsed: Date.now() - started };
    await sleep(150);
  }
};

const clearComposer = async (cdp) => {
  await cdp.evaluate(`(() => {
    const root = document.querySelector('[data-chat-composer]') || document.body;
    [...root.querySelectorAll('button[aria-label="删除"]')].forEach((b) => b.click());
    return true;
  })()`);
  await sleep(350);
};

const clickRetry = (cdp) =>
  cdp.evaluate(`(() => {
    const root = document.querySelector('[data-chat-composer]') || document.body;
    const b = [...root.querySelectorAll('button[aria-label]')].find((x) => (x.getAttribute('aria-label') || '').includes('点击重试'));
    if (!b) return false;
    b.click();
    return b.getAttribute('aria-label');
  })()`);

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

/** 页面内 DataTransfer 构造 File 塞进 file input（用于 0 字节 / SVG 这类不需要设备文件的场景） */
const injectByDataTransfer = (cdp, { name, type, content = '' }) =>
  cdp.evaluate(`(() => {
    const el = document.querySelectorAll('input[type=file]')[2];
    if (!el) return 'no-input';
    const file = new File([${JSON.stringify(content)}], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} });
    const dt = new DataTransfer();
    dt.items.add(file);
    el.files = dt.files;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { name: file.name, size: file.size };
  })()`);

/** fetch 包装：mode=rejectFirst 第一次 /files 直接 reject；mode=hang 永不 resolve */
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
      if (isFiles && ${JSON.stringify(mode)} === 'rejectFirst' && first) {
        first = false;
        return Promise.reject(new TypeError('Failed to fetch'));
      }
      if (isFiles && ${JSON.stringify(mode)} === 'hang') {
        return new Promise(() => {});
      }
      return original.apply(this, args);
    };
    return true;
  })()`);

const removeFetchPatch = (cdp) =>
  cdp.evaluate(`(() => { if (window.__vuOrigFetch) { window.fetch = window.__vuOrigFetch; delete window.__vuOrigFetch; } return true; })()`);

const fetchLog = (cdp) => cdp.evaluate('window.__vuFetchLog || []');

const snapshot = (cdp) =>
  cdp.evaluate(`(() => ({
    version: document.querySelector('meta[name="application-version"]')?.content ?? null,
    mainScript: [...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null,
    provider: window.chatDisplayPrefs?.read?.('provider', ''),
    keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length,
    custom: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
    textarea: !!document.querySelector('textarea'),
    body: (document.body.innerText || '').slice(0, 160),
  }))()`);

const openSettingsDataPanel = async (cdp) => {
  const clickedGear = await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '设置' && x.offsetParent);
    if (!b) return false;
    b.click();
    return true;
  })()`);
  await sleep(800);
  const openedData = await cdp.evaluate(`(() => {
    const nodes = [...document.querySelectorAll('button,div[class*=row],div[class*=Row]')].filter((el) => el.offsetParent);
    const row = nodes.find((el) => (el.textContent || '').trim() === '数据管理');
    if (!row) return false;
    (row.closest('button') || row).click();
    return true;
  })()`);
  await sleep(800);
  return { clickedGear, openedData };
};

const deleteKeyInSettings = async (cdp) => {
  const clickedDelete = await cdp.evaluate(`(() => {
    const buttons = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
    const b = buttons.find((x) => (x.textContent || '').trim() === '删除');
    if (!b) return false;
    b.click();
    return true;
  })()`);
  await sleep(500);
  const confirmed = await cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.textContent || '').trim() === '确认删除');
    if (!b) return false;
    b.click();
    return true;
  })()`);
  await sleep(700);
  return { clickedDelete, confirmed };
};

const closeSettingsToHome = async (cdp) => {
  for (let i = 0; i < 8; i += 1) {
    const body = await cdp.evaluate('(document.body.innerText || "").slice(0, 80)');
    if (body.includes('欢迎回来')) return body;
    const clicked = await cdp.evaluate(`(() => {
      const back = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.getAttribute('aria-label') || '') === '返回');
      if (back) { back.click(); return 'back'; }
      const close = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => ((x.getAttribute('aria-label') || '').includes('关闭') || (x.textContent || '').trim() === '取消'));
      if (close) { close.click(); return 'close'; }
      return 'none';
    })()`);
    if (clicked === 'none') break;
    await sleep(650);
  }
  return cdp.evaluate('(document.body.innerText || "").slice(0, 80)');
};

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
await cdp.send('Network.enable');
cdp.on('Network.requestWillBeSent', (params) => {
  const url = params.request?.url ?? '';
  if (/deepseek\.com/.test(url)) requests.push({ url: url.replace('https://api.deepseek.com', ''), method: params.request?.method, t: Date.now() });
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
  result.afterFakeKey = await snapshot(cdp);

  // ---------- A：假 Key 真 401 ----------
  resetRequests();
  await injectFiles(cdp, [`${FIX}/vr-tiny.png`], { inputIndex: 2 });
  const aFailed = await waitFailed(cdp, { timeout: 25000 });
  await sleep(400);
  result.cases.push({
    id: 'A',
    name: '假 Key 真 401',
    card: aFailed.card,
    elapsedMs: aFailed.elapsed,
    filesRequests: requests.filter((item) => /\/files/.test(item.url)).length,
    requestTimestamps: requests.filter((item) => /\/files/.test(item.url)).map((item) => item.t),
    toasts: await readToasts(cdp),
    send: await readSendButton(cdp),
  });
  await screenshot(cdp, join(OUT, 'screenshots', 'A-fakekey-401-468.png'));

  // ---------- B：网络类错误自动重试一次 ----------
  await clearComposer(cdp);
  resetRequests();
  await installFetchPatch(cdp, 'rejectFirst');
  await injectFiles(cdp, [`${FIX}/vr-tiny-2.png`], { inputIndex: 2 });
  const bFailed = await waitFailed(cdp, { timeout: 30000 });
  await sleep(400);
  result.cases.push({
    id: 'B',
    name: 'fetch 首次 reject → 自动重试',
    card: bFailed.card,
    elapsedMs: bFailed.elapsed,
    fetchAttempts: await fetchLog(cdp),
    filesRequests: requests.filter((item) => /\/files/.test(item.url)).length,
    toasts: await readToasts(cdp),
  });
  await removeFetchPatch(cdp);
  await clearComposer(cdp);
  await screenshot(cdp, join(OUT, 'screenshots', 'B-network-retry-468.png'));

  // ---------- C：0 字节文件（DataTransfer） ----------
  resetRequests();
  const cInject = await injectByDataTransfer(cdp, { name: 'vr-zero-dt.png', type: 'image/png', content: '' });
  await sleep(700);
  result.cases.push({
    id: 'C',
    name: '0 字节文件（DataTransfer）',
    inject: cInject,
    toasts: await readToasts(cdp),
    composer: await cardOf(cdp),
    filesRequests: requests.filter((item) => /\/files/.test(item.url)).length,
  });

  // ---------- D：SVG ----------
  resetRequests();
  const dInject = await injectByDataTransfer(cdp, { name: 'vr-bad.svg', type: 'image/svg+xml', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' });
  await sleep(700);
  result.cases.push({
    id: 'D',
    name: 'SVG 图片（DataTransfer）',
    inject: dInject,
    toasts: await readToasts(cdp),
    composer: await cardOf(cdp),
    filesRequests: requests.filter((item) => /\/files/.test(item.url)).length,
  });

  // ---------- E：上传未完成点发送 ----------
  await clearComposer(cdp);
  resetRequests();
  await installFetchPatch(cdp, 'hang');
  await injectFiles(cdp, [`${FIX}/vr-tiny-3.png`], { inputIndex: 2 });
  await sleep(700);
  const eBefore = await cardOf(cdp);
  await typeText(cdp, 'VR 上传中点发送测试');
  const eSend = await clickSend(cdp);
  await sleep(900);
  result.cases.push({
    id: 'E',
    name: '上传未完成点发送',
    sendClick: eSend,
    cardBeforeKeep: eBefore,
    toasts: await readToasts(cdp),
    composerAfter: await cardOf(cdp),
    messagesRequests: requests.filter((item) => /\/messages/.test(item.url)).length,
    send: await readSendButton(cdp),
  });
  await removeFetchPatch(cdp);
  await clearComposer(cdp);

  // ---------- F：无 Key 点重试（设置页删 Key，不刷新） ----------
  await clearComposer(cdp);
  resetRequests();
  await injectFiles(cdp, [`${FIX}/vr-tiny-4.png`], { inputIndex: 2 });
  const fFailed = await waitFailed(cdp, { timeout: 25000 });
  const nav = await openSettingsDataPanel(cdp);
  const del = await deleteKeyInSettings(cdp);
  const keyLenAfterDelete = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length`);
  await closeSettingsToHome(cdp);
  await sleep(500);
  const fCardBeforeRetry = await cardOf(cdp);
  const filesBeforeRetry = requests.filter((item) => /\/files/.test(item.url)).length;
  const retryBeforeKey = await cdp.evaluate(`(() => {
    const root = document.querySelector('[data-chat-composer]') || document.body;
    const b = [...root.querySelectorAll('button[aria-label]')].find((x) => (x.getAttribute('aria-label') || '').includes('点击重试'));
    return b ? b.getAttribute('aria-label') : null;
  })()`);
  const retryClicked = await clickRetry(cdp);
  await sleep(1500);
  result.cases.push({
    id: 'F',
    name: '无 Key 点重试',
    failedCard: fFailed.card,
    settingsNav: nav,
    keyDelete: del,
    keyLenAfterDelete,
    retryLabelBeforeClick: retryBeforeKey,
    retryClicked,
    toasts: await readToasts(cdp),
    filesRequestsBeforeRetry: filesBeforeRetry,
    filesRequestsAfterRetry: requests.filter((item) => /\/files/.test(item.url)).length,
    composer: await cardOf(cdp),
  });
  await screenshot(cdp, join(OUT, 'screenshots', 'F-nokey-retry-468.png'));

  // 还原 Key 再继续（后面的合成测试需要真 Key 一起被替换成假 Key）
  await cdp.evaluate(`window.DeepSeekAndroid.setApiKey('${FAKE_KEY}')`);
  await cdp.reload();
  await sleep(900);
  await clearComposer(cdp);

  // ---------- H：边界文件（真文件通道） ----------
  const boundaryCases = [
    { id: 'H1', name: '0 字节 .png（真实 file input）', path: `${FIX}/vr-zero.png` },
    { id: 'H2', name: '65MB .png（超 64MB）', path: `${FIX}/vr-65mb.png` },
    { id: 'H3', name: '无扩展名 vr-noext', path: `${FIX}/vr-noext` },
    { id: 'H4', name: '超长中文+emoji 文件名 .png', path: `${FIX}/vr-超长中文文件名-附件上传失败复现测试-一二三四五六七八九十😀😀😀😀.png` },
    { id: 'H5', name: '30MB 随机内容 .png', path: `${FIX}/vr-30mb.png` },
  ];
  synthetic = { status: 401, message: 'Authentication Fails, Your api key: ****test is invalid', delayMs: 60 };
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*anthropic/v1/files*', requestStage: 'Request' }] });
  for (const item of boundaryCases) {
    await clearComposer(cdp);
    resetRequests();
    const inject = await injectFiles(cdp, [item.path], { inputIndex: 2 }).catch((error) => ({ error: String(error.message) }));
    await sleep(1200);
    let card = null;
    let waitMs = 0;
    for (let i = 0; i < 40; i += 1) {
      const composer = await readComposer(cdp);
      const failed = composer.images.find((x) => x.staticLabel || (x.retryLabel && x.retryLabel !== '删除'));
      if (failed) {
        card = failed;
        break;
      }
      waitMs += 150;
      await sleep(150);
    }
    result.boundary.push({
      id: item.id,
      name: item.name,
      inject,
      toasts: await readToasts(cdp),
      card,
      intercepted: intercepted.length,
      filesRequests: requests.filter((x) => /\/files/.test(x.url)).length,
      waitMs,
    });
    await sleep(400);
  }

  // ---------- 合成状态码文案矩阵 ----------
  const matrix = [
    { status: 402, message: 'Insufficient Balance' },
    { status: 408, message: 'Request Timeout' },
    { status: 413, message: 'Request Entity Too Large' },
    { status: 429, message: 'Rate limit reached for requests' },
    { status: 503, message: 'Service Unavailable' },
    { status: 400, message: 'You have uploaded an unsupported image. Please ensure the image is valid.' },
  ];
  for (const item of matrix) {
    await clearComposer(cdp);
    resetRequests();
    synthetic = { status: item.status, message: item.message, delayMs: 60 };
    await injectFiles(cdp, [`${FIX}/vr-tiny-5.png`], { inputIndex: 2 });
    let card = null;
    for (let i = 0; i < 60; i += 1) {
      const composer = await readComposer(cdp);
      const failed = composer.images.find((x) => x.staticLabel || (x.retryLabel && x.retryLabel !== '删除'));
      if (failed) {
        card = failed;
        break;
      }
      await sleep(150);
    }
    result.matrix.push({ status: item.status, card, intercepted: intercepted.length, filesRequests: requests.filter((x) => /\/files/.test(x.url)).length, toasts: await readToasts(cdp) });
    await sleep(300);
  }
  synthetic = null;
  await cdp.send('Fetch.disable').catch(() => {});
  await clearComposer(cdp);

  // ---------- G：回归，自定义供应商图片内联发送 ----------
  await cdp.evaluate(`window.CustomAndroid.saveConfig(JSON.stringify({ name: 'vr-mock', baseUrl: '${MOCK}/v1', model: 'mock-model', apiKey: '' }))`);
  await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'custom')`);
  await sleep(200);
  await cdp.reload();
  await sleep(1000);
  await fetch(`${MOCK}/_reset`, { method: 'POST' }).then((r) => r.text());
  await injectFiles(cdp, [`${FIX}/vr-tiny-6.png`], { inputIndex: 2 });
  await sleep(800);
  const gComposer = await cardOf(cdp);
  await typeText(cdp, 'VR 回归自定义内联图片');
  await clickSend(cdp);
  let gText = '';
  for (let i = 0; i < 80; i += 1) {
    await sleep(250);
    gText = await cdp.evaluate('(document.body.innerText || "")');
    if (/MOCK-REPLY|上传失败|没能读取/.test(gText)) break;
  }
  const stats = await (await fetch(`${MOCK}/_stats`)).json();
  result.regression = {
    composerBeforeSend: gComposer,
    bodyTail: gText.slice(-500),
    mockTotal: stats.total,
    mockRequest: stats.requests[0] ? { hasImagePart: stats.requests[0].hasImagePart, imageBase64Len: stats.requests[0].imageBase64Len, bodyLen: stats.requests[0].bodyLen } : null,
    filesRequestsToDeepSeek: requests.filter((x) => /\/files/.test(x.url)).length,
  };
  await screenshot(cdp, join(OUT, 'screenshots', 'G-regression-inline-468.png'));

  // 清理自定义配置/provider
  await cdp.evaluate(`(() => { try { window.CustomAndroid.clear(); } catch (e) {} return true; })()`);
  await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'deepseek')`);
  await sleep(200);
  await cdp.reload();
  await sleep(900);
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
    }
  } catch (error) {
    result.restoreError = String(error && error.message);
  }
  cdp.close();
}

writeFileSync(join(OUT, 'fix-468-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
