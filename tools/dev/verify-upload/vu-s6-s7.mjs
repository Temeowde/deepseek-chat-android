/*
 * 场景6（并发与竞态）+ 场景7（失败后重试）。
 * 状态：假 Key（只为让 ensureAttachmentKey 放行）。上传请求由 CDP Fetch 合成响应控制，
 * 不会真的把文件发到 api.deepseek.com；网络失败用 CDP Network.emulateNetworkConditions(offline) 制造。
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ensureForward, injectFiles, readComposer, readSendButton, readToasts, screenshot, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const FIX = '/sdcard/Download/vr-fixtures';
const FAKE_KEY = 'sk-invalid-upload-test';
const result = { version: null };
let synthetic = { status: 503, message: 'Service Unavailable', delayMs: 0 };

let realKey = null;
let realKeyHash = null;
const requests = [];
const failures = [];
let pausedFulfill = [];

const netCount = (pattern) => requests.filter((item) => new RegExp(pattern).test(item.url)).length;

const cardState = (item) => (!item ? 'none' : item.staticLabel ? `static:${item.staticLabel}` : item.retryLabel && item.retryLabel !== '删除' ? `retry:${item.retryLabel}` : item.hasSpinner ? 'uploading' : 'done');

async function sampleComposer(cdp) {
  const composer = await readComposer(cdp);
  return {
    total: composer.images.length + composer.cards.length,
    images: composer.images.map((item) => ({ name: item.name, state: cardState(item), overlay: item.overlayText })),
    cards: composer.cards.map((item) => ({ name: item.name, sub: item.sub })),
    send: await readSendButton(cdp),
  };
}

async function clearComposer(cdp) {
  await cdp.evaluate(`(() => {
    const root = document.querySelector('[data-chat-composer]') || document.body;
    const btns = [...root.querySelectorAll('button[aria-label="删除"]')];
    btns.forEach((b) => b.click());
    return btns.length;
  })()`);
  await sleep(400);
}

async function clickByLabel(cdp, label) {
  return cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => ((x.getAttribute('aria-label') || '') === ${JSON.stringify(label)} || (x.textContent || '').trim() === ${JSON.stringify(label)}) && x.offsetParent);
    if (!b) return false;
    b.click();
    return true;
  })()`);
}

async function clickRetry(cdp) {
  return cdp.evaluate(`(() => {
    const root = document.querySelector('[data-chat-composer]') || document.body;
    const b = [...root.querySelectorAll('button[aria-label]')].find((x) => (x.getAttribute('aria-label') || '').includes('点击重试'));
    if (!b) return false;
    b.click();
    return true;
  })()`);
}

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
await cdp.send('Network.enable');
cdp.on('Network.requestWillBeSent', (params) => {
  const url = params.request?.url ?? '';
  if (!/deepseek\.com/.test(url)) return;
  requests.push({ url: url.replace('https://api.deepseek.com', ''), method: params.request?.method, t: Date.now(), id: params.requestId });
});
cdp.on('Network.loadingFailed', (params) => {
  const request = requests.find((item) => item.id === params.requestId);
  failures.push({ url: request?.url ?? '?', error: params.errorText, t: Date.now() });
});
cdp.on('Fetch.requestPaused', (params) => {
  const { requestId, request } = params;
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
  const cfg = { ...synthetic };
  const run = async () => {
    try {
      if (cfg.delayMs) await sleep(cfg.delayMs);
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

  // ---------- S7a：网络错误（离线）→ 可重试卡片 → 点重试是否真的重新发起 ----------
  await cdp.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const liBefore = requests.length;
  await injectFiles(cdp, [`${FIX}/vr-tiny.png`], { inputIndex: 2 });
  let offlineCard = null;
  for (let i = 0; i < 100; i += 1) {
    await sleep(200);
    const composer = await readComposer(cdp);
    const item = composer.images[0];
    if (item && (item.staticLabel || (item.retryLabel && item.retryLabel !== '删除'))) {
      offlineCard = item;
      break;
    }
  }
  result.s7Offline = {
    card: offlineCard,
    toasts: await readToasts(cdp),
    requests: requests.slice(liBefore),
    failures: failures.slice(-6),
    send: await readSendButton(cdp),
  };
  await screenshot(cdp, join(OUT, 'screenshots', 's7a-offline-fail.png'));
  result.s7Offline.screenshot = 'screenshots/s7a-offline-fail.png';

  const retryClicked = await clickRetry(cdp);
  await sleep(1800);
  result.s7Offline.retryClicked = retryClicked;
  result.s7Offline.requestsAfterRetry = requests.slice(liBefore);
  result.s7Offline.failuresAfterRetry = failures.slice(-6);
  result.s7Offline.cardAfterRetry = (await readComposer(cdp)).images[0] ?? null;
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await sleep(300);
  await clearComposer(cdp);

  // ---------- S7b：401（合成）→ 不可重试，重试图标消失 ----------
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*anthropic/v1/files*', requestStage: 'Request' }] });
  synthetic = { status: 401, message: 'Authentication Fails, Your api key: ****test is invalid', delayMs: 100 };
  await injectFiles(cdp, [`${FIX}/vr-tiny.png`], { inputIndex: 2 });
  for (let i = 0; i < 60; i += 1) {
    await sleep(200);
    const composer = await readComposer(cdp);
    if (composer.images[0]?.staticLabel) break;
  }
  result.s7AuthFourZeroOne = { card: (await readComposer(cdp)).images[0] ?? null, retryButton: await clickRetry(cdp) };
  await sleep(500);
  result.s7AuthFourZeroOne.requestsAfterRetryAttempt = requests.filter((item) => /\/files/.test(item.url)).length;
  await clearComposer(cdp);

  // ---------- S6a：一次加 10 个文件后立刻点发送 ----------
  await screenshot(cdp, join(OUT, 'screenshots', 's6-before-10files.png'));
  synthetic = { status: 503, message: 'Service Unavailable', delayMs: 1200 };
  const files = Array.from({ length: 10 }, (_, i) => `${FIX}/vr-tiny-${i + 1}.png`);
  files[0] = `${FIX}/vr-tiny-1.png`;
  const filesOk = [`${FIX}/vr-tiny.png`, ...Array.from({ length: 9 }, (_, i) => `${FIX}/vr-tiny-${i + 2}.png`)];
  const messagesBefore = netCount('/messages');
  const batchInject = await injectFiles(cdp, filesOk, { inputIndex: 2 });
  const timeline = [];
  const startedAt = Date.now();
  let sentDuringUpload = false;
  for (let i = 0; i < 40; i += 1) {
    await sleep(250);
    const state = await sampleComposer(cdp);
    timeline.push({ t: Date.now() - startedAt, ...state, messages: netCount('/messages') });
    if (!sentDuringUpload && Date.now() - startedAt > 500) {
      // 上传过程中点两次发送
      await clickByLabel(cdp, '发送');
      await sleep(120);
      await clickByLabel(cdp, '发送');
      sentDuringUpload = true;
      timeline.push({ t: Date.now() - startedAt, event: 'double-click-send-during-upload' });
    }
    const allSettled = state.images.length === 10 && state.images.every((item) => item.state !== 'uploading');
    if (allSettled && i > 6) break;
  }
  const afterBatch = await sampleComposer(cdp);
  const messagesAfterUploadPhase = netCount('/messages');
  // 全部失败后再点两次发送
  await clickByLabel(cdp, '发送');
  await sleep(120);
  await clickByLabel(cdp, '发送');
  await sleep(1200);
  result.s6Batch = {
    inject: batchInject,
    timeline,
    final: afterBatch,
    toasts: await readToasts(cdp),
    messagesBefore,
    messagesAfterUploadPhase,
    messagesAfterSendClicks: netCount('/messages'),
    bodyText: await cdp.evaluate('(document.body.innerText || "").slice(0, 300)'),
  };
  await screenshot(cdp, join(OUT, 'screenshots', 's6-10files-final.png'));
  result.s6Batch.screenshot = 'screenshots/s6-10files-final.png';
  await clearComposer(cdp);

  // ---------- S6b：上传中切到别的会话再切回 ----------
  synthetic = { status: 503, message: 'Service Unavailable', delayMs: 2500 };
  await injectFiles(cdp, [`${FIX}/vr-tiny-2.png`, `${FIX}/vr-tiny-3.png`, `${FIX}/vr-tiny-4.png`], { inputIndex: 2 });
  await sleep(400);
  const beforeSwitch = await sampleComposer(cdp);
  await clickByLabel(cdp, '打开边栏');
  await sleep(800);
  const openedSession = await cdp.evaluate(`(() => {
    const item = [...document.querySelectorAll('div[class*=item]')].find((el) => el.offsetParent && (el.textContent || '').trim().length > 1 && el.className.indexOf('section') < 0);
    if (!item) return null;
    const title = (item.textContent || '').trim().slice(0, 30);
    item.click();
    return title;
  })()`);
  await sleep(1600);
  const inOtherSession = await sampleComposer(cdp);
  await clickByLabel(cdp, '开启新对话');
  await sleep(700);
  const backHome = await sampleComposer(cdp);
  await sleep(3000);
  const settled = await sampleComposer(cdp);
  result.s6Switch = { beforeSwitch, openedSession, inOtherSession, backHome, settled, toasts: await readToasts(cdp) };
  await screenshot(cdp, join(OUT, 'screenshots', 's6-after-switch.png'));

  // ---------- S6c：上传中删除该附件卡片 ----------
  await clearComposer(cdp);
  synthetic = { status: 503, message: 'Service Unavailable', delayMs: 3500 };
  await injectFiles(cdp, [`${FIX}/vr-tiny-5.png`], { inputIndex: 2 });
  await sleep(500);
  const uploadingBeforeDelete = await sampleComposer(cdp);
  const deleted = await cdp.evaluate(`(() => {
    const root = document.querySelector('[data-chat-composer]') || document.body;
    const b = root.querySelector('button[aria-label="删除"]');
    if (!b) return false;
    b.click();
    return true;
  })()`);
  await sleep(1200);
  const afterDelete = await sampleComposer(cdp);
  await sleep(4500);
  const afterDeleteLater = await sampleComposer(cdp);
  result.s6DeleteDuringUpload = {
    uploadingBeforeDelete,
    deleted,
    afterDelete,
    afterDeleteLater,
    toasts: await readToasts(cdp),
    console: cdp.consoleLines.slice(-20),
  };
  await screenshot(cdp, join(OUT, 'screenshots', 's6-delete-midupload.png'));
  result.requestSummary = {
    files: netCount('/files'),
    messages: netCount('/messages'),
    sample: requests.slice(-20),
    failures: failures.slice(-10),
  };
} finally {
  try {
    await cdp.send('Fetch.disable').catch(() => {});
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => {});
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

writeFileSync(join(OUT, 's6-s7-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
