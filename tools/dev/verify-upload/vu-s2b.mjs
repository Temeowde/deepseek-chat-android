/*
 * 场景2 复核：假 Key 真请求 api.deepseek.com/anthropic/v1/files，用 CDP Network 域抓真实请求/响应，
 * 证明界面「上传失败」背后是 HTTP 401（而不是网络错误/本地错误）。同时记录 logcat。
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { adb, connect, ensureForward, injectFiles, readComposer, readSendButton, readToasts, screenshot, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const FAKE_KEY = 'sk-invalid-upload-test';
const result = {};

const net = [];
const bodies = [];
let requestIds = new Map();

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
await cdp.send('Network.enable', { maxTotalBufferSize: 20_000_000, maxResourceBufferSize: 5_000_000 });
cdp.on('Network.requestWillBeSent', (params) => {
  const url = params.request?.url ?? '';
  if (!/deepseek\.com/.test(url)) return;
  const record = {
    requestId: params.requestId,
    type: params.type,
    method: params.request?.method,
    url,
    t: Date.now(),
    headers: Object.keys(params.request?.headers ?? {}).reduce((acc, k) => {
      if (/key|auth/i.test(k)) acc[k] = '<redacted>';
      else acc[k] = params.request.headers[k];
      return acc;
    }, {}),
    postDataLen: params.request?.postData ? params.request.postData.length : null,
    hasPostData: !!params.request?.hasPostData,
    frameUrl: params.documentURL ?? null,
  };
  net.push(record);
  requestIds.set(params.requestId, record);
});
cdp.on('Network.responseReceived', (params) => {
  const record = requestIds.get(params.requestId);
  if (!record) return;
  record.status = params.response?.status;
  record.statusText = params.response?.statusText;
  record.mimeType = params.response?.mimeType;
  record.remoteIP = params.response?.remoteIPAddress;
  record.responseHeaders = Object.keys(params.response?.headers ?? {}).reduce((acc, k) => {
    acc[k] = /key/i.test(k) ? '<redacted>' : params.response.headers[k];
    return acc;
  }, {});
});
cdp.on('Network.loadingFinished', (params) => {
  const record = requestIds.get(params.requestId);
  if (!record) return;
  record.encodedDataLength = params.encodedDataLength;
  record.finishedAt = Date.now();
  record.durationMs = record.finishedAt - record.t;
});
cdp.on('Network.loadingFailed', (params) => {
  const record = requestIds.get(params.requestId);
  if (!record) return;
  record.failed = params.errorText;
  record.canceled = params.canceled;
});
cdp.on('LoadingFailed', () => {});

let realKey = null;
let realKeyHash = null;
try {
  realKey = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '')`);
  realKeyHash = createHash('sha256').update(realKey).digest('hex');
  result.realKeyLen = realKey.length;
  result.version = await cdp.evaluate(`document.querySelector('meta[name="application-version"]')?.content ?? null`);

  adb('logcat', '-c');
  await cdp.evaluate(`window.DeepSeekAndroid.setApiKey('${FAKE_KEY}')`);
  await cdp.reload();
  await sleep(900);
  result.afterSetKeyLen = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length`);

  result.injection = await injectFiles(cdp, ['/sdcard/Download/vr-fixtures/vr-tiny.png'], { inputIndex: 2 });
  // 等卡片进入失败态
  let card = null;
  for (let i = 0; i < 100; i += 1) {
    await sleep(200);
    const composer = await readComposer(cdp);
    const item = composer.images[0];
    if (item && (item.staticLabel || (item.retryLabel && item.retryLabel !== '删除'))) {
      card = item;
      break;
    }
  }
  result.card = card;
  result.toasts = await readToasts(cdp);
  result.send = await readSendButton(cdp);
  await sleep(500);
  // 拉响应体
  for (const record of net) {
    if (!record.status) continue;
    try {
      const body = await cdp.send('Network.getResponseBody', { requestId: record.requestId });
      bodies.push({ url: record.url, status: record.status, body: String(body?.result?.body ?? '').slice(0, 600), base64Encoded: body?.result?.base64Encoded });
    } catch (error) {
      bodies.push({ url: record.url, status: record.status, error: String(error.message).slice(0, 200) });
    }
  }
  result.net = net;
  result.bodies = bodies;
  result.console = cdp.consoleLines.slice(-40);
  result.bodyText = await cdp.evaluate('(document.body.innerText || "").slice(0, 400)');
  await screenshot(cdp, join(OUT, 'screenshots', 's2b-fakekey-401.png'));
  result.screenshot = 'screenshots/s2b-fakekey-401.png';
  const logcat = adb('logcat', '-d', '-t', '1200');
  const lines = logcat.split(/\r?\n/).filter((line) => /upload|fetch|net::|CORS|cleartext|ERR_|401|deepseek\.com|chromium/i.test(line));
  writeFileSync(join(OUT, 'logcat-s2b.txt'), logcat);
  result.logcat = lines.slice(-60);
} finally {
  try {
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

writeFileSync(join(OUT, 's2b-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
