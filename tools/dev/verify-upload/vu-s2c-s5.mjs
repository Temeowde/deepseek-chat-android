/*
 * 场景2补充（错误文案矩阵：用 CDP Fetch 合成服务端响应，客户端代码路径真实）+ 场景5（边界文件）。
 *
 * 说明：合成响应只替换「服务端返回什么」，前端 fetch/错误分类/附件卡片渲染全是真代码；
 * 这样可以在不向 api.deepseek.com 发大流量请求的前提下，覆盖 400 解析失败 / 配额 / 402 / 413 / 429 / 503。
 * 前提状态：假 Key（只为让 ensureAttachmentKey 放行），请求全部被 Fetch 域拦截，不会真的出网。
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ensureForward, injectFiles, readComposer, readSendButton, readToasts, screenshot, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const FAKE_KEY = 'sk-invalid-upload-test';
const FIX = '/sdcard/Download/vr-fixtures';
const result = { version: null, cases: [], boundary: [] };

let synthetic = { status: 503, message: 'synthetic default', delayMs: 0, contentType: 'application/json' };
const intercepted = [];
let realKey = null;
let realKeyHash = null;

const JSON_HEADERS = [
  { name: 'Content-Type', value: 'application/json' },
  { name: 'Access-Control-Allow-Origin', value: '*' },
  { name: 'Access-Control-Allow-Headers', value: '*' },
  { name: 'Access-Control-Allow-Methods', value: 'POST, OPTIONS' },
];

const fulfill = (cdp, requestId, cfg) => {
  const body =
    cfg.rawBody ??
    JSON.stringify({ type: 'error', error: { type: 'synthetic_error', message: cfg.message } });
  return cdp.send('Fetch.fulfillRequest', {
    requestId,
    responseCode: cfg.status,
    responseHeaders: JSON_HEADERS,
    body: Buffer.from(body).toString('base64'),
  });
};

const net = (cdp) => cdp.evaluate('window.__vuNet || []');

async function waitComposerState(cdp, { timeout = 15000 } = {}) {
  const started = Date.now();
  for (;;) {
    const composer = await readComposer(cdp);
    const item = composer.images[0] ?? composer.cards[0];
    const failed = composer.images.find((i) => i.staticLabel || (i.retryLabel && i.retryLabel !== '删除'));
    const uploading = composer.images.find((i) => i.hasSpinner);
    if (failed) return { composer, failed, elapsed: Date.now() - started };
    if (!uploading && composer.images.length === 0 && composer.cards.length === 0) {
      return { composer, elapsed: Date.now() - started, noCard: true };
    }
    if (Date.now() - started > timeout) return { composer, elapsed: Date.now() - started, timeout: true };
    await sleep(200);
  }
}

async function clearComposer(cdp) {
  await cdp.evaluate(`(() => {
    const root = document.querySelector('[data-chat-composer]') || document.body;
    const btns = [...root.querySelectorAll('button[aria-label="删除"]')];
    btns.forEach((b) => b.click());
    return btns.length;
  })()`);
  await sleep(350);
}

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');

cdp.on('Fetch.requestPaused', (params) => {
  const { requestId, request } = params;
  if (request.method === 'OPTIONS') {
    cdp
      .send('Fetch.fulfillRequest', {
        requestId,
        responseCode: 204,
        responseHeaders: JSON_HEADERS,
      })
      .catch(() => {});
    return;
  }
  const cfg = { ...synthetic };
  intercepted.push({ url: request.url, method: request.method, status: cfg.status, t: Date.now(), delayMs: cfg.delayMs });
  const run = async () => {
    if (cfg.delayMs) await sleep(cfg.delayMs);
    try {
      await fulfill(cdp, requestId, cfg);
    } catch {}
  };
  void run();
});

try {
  realKey = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '')`);
  realKeyHash = createHash('sha256').update(realKey).digest('hex');
  result.version = await cdp.evaluate(`document.querySelector('meta[name="application-version"]')?.content ?? null`);
  await cdp.evaluate(`window.DeepSeekAndroid.setApiKey('${FAKE_KEY}')`);
  await cdp.reload();
  await sleep(900);
  result.afterSetKeyLen = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length`);
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*anthropic/v1/files*', requestStage: 'Request' }] });

  // ---------- 场景2 文案矩阵 ----------
  const matrix = [
    { name: '400 解析失败（图片不支持/损坏）', status: 400, message: 'You have uploaded an unsupported image. Please ensure the image is valid.' },
    { name: '400 文件数配额', status: 400, message: 'User file count limit exceeded, current limit 1000' },
    { name: '400 存储配额', status: 400, message: 'User storage quota exceeded, current limit 5.0 GB' },
    { name: '400 通用参数错误', status: 400, message: 'some generic bad request from server' },
    { name: '401 鉴权失败（真实形态的合成版）', status: 401, message: 'Authentication Fails, Your api key: ****test is invalid' },
    { name: '402 余额不足', status: 402, message: 'Insufficient Balance' },
    { name: '413 请求体过大', status: 413, message: 'Request Entity Too Large' },
    { name: '429 限流', status: 429, message: 'Rate limit reached for requests' },
    { name: '503 服务端繁忙', status: 503, message: 'Service Unavailable' },
  ];
  for (const item of matrix) {
    await clearComposer(cdp);
    synthetic = { status: item.status, message: item.message, delayMs: 120 };
    const beforeCount = intercepted.length;
    await injectFiles(cdp, [`${FIX}/vr-tiny.png`], { inputIndex: 2 });
    const state = await waitComposerState(cdp, { timeout: 15000 });
    const toasts = await readToasts(cdp);
    result.cases.push({
      case: item.name,
      syntheticStatus: item.status,
      intercepted: intercepted.length - beforeCount,
      card: state.failed ?? null,
      allImages: state.composer.images,
      noCard: state.noCard ?? false,
      elapsedMs: state.elapsed,
      toasts,
      send: await readSendButton(cdp),
    });
    await sleep(250);
  }
  await clearComposer(cdp);

  // ---------- 场景5 边界文件 ----------
  await screenshot(cdp, join(OUT, 'screenshots', 's5-after-matrix.png'));
  const boundaryCases = [
    { name: '0 字节 .png', path: `${FIX}/vr-zero.png`, expect: '客户端应接受（大小校验通过），随后上传；这里合成 401 观察卡片' },
    { name: '65MB .png（超单文件 64MB 上限）', path: `${FIX}/vr-65mb.png`, expect: '客户端应直接拒绝并 toast 大小超限' },
    { name: '无扩展名文件 vr-noext', path: `${FIX}/vr-noext`, expect: '客户端应直接拒绝并 toast 格式不支持' },
    { name: '超长中文+emoji 文件名 .png', path: `${FIX}/vr-超长中文文件名-附件上传失败复现测试-一二三四五六七八九十😀😀😀😀.png`, expect: '客户端接受，文件名原样显示' },
    { name: '30MB 随机内容 .png（非法图片）', path: `${FIX}/vr-30mb.png`, expect: '客户端接受（≤64MB），解码失败后仍上传' },
  ];
  for (const item of boundaryCases) {
    await clearComposer(cdp);
    synthetic = { status: 401, message: 'Authentication Fails, Your api key: ****test is invalid', delayMs: 120 };
    const beforeCount = intercepted.length;
    const injectResult = await injectFiles(cdp, [item.path], { inputIndex: 2 }).catch((error) => ({ error: String(error.message) }));
    const state = await waitComposerState(cdp, { timeout: 25000 });
    const toasts = await readToasts(cdp);
    result.boundary.push({
      case: item.name,
      expectation: item.expect,
      inject: injectResult,
      intercepted: intercepted.length - beforeCount,
      card: state.failed ?? null,
      allImages: state.composer.images,
      allCards: state.composer.cards,
      toasts,
      elapsedMs: state.elapsed,
    });
    await sleep(300);
  }
  result.interceptedTotal = intercepted.length;
  result.interceptedSample = intercepted.slice(-14);
  await clearComposer(cdp);
  await screenshot(cdp, join(OUT, 'screenshots', 's5-after-boundary.png'));
  result.finalBodyText = await cdp.evaluate('(document.body.innerText || "").slice(0, 300)');
} finally {
  try {
    await cdp.send('Fetch.disable').catch(() => {});
    if (realKey !== null) {
      await cdp.evaluate(`window.DeepSeekAndroid.setApiKey(${JSON.stringify(realKey)})`);
      await cdp.reload();
      await sleep(900);
      const digest = await cdp.evaluate(`(async () => {
        const key = String(window.DeepSeekAndroid?.getApiKey?.() ?? '');
        const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
        return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
      })()`);
      result.realKeyRestored = digest === realKeyHash;
      result.afterRestoreKeyLen = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length`);
    }
  } catch (error) {
    result.restoreError = String(error && error.message);
  }
  cdp.close();
}

writeFileSync(join(OUT, 's2c-s5-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
