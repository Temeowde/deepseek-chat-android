/*
 * 4.6.10 并发/竞态快速复测：一次加 10 个文件 + 立刻连点发送；上传中删卡片；上传中切会话再切回。
 * 假 Key；上传响应由 CDP Fetch 合成 503（延迟 1200ms/3000ms），不发真实大流量。
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ensureForward, injectFiles, readComposer, readSendButton, readToasts, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const FIX = '/sdcard/Download/vr-fixtures';
const FAKE_KEY = 'sk-invalid-upload-test';
const result = {};
let realKey = null;
let realKeyHash = null;
let synthetic = { status: 503, message: 'Service Unavailable', delayMs: 1200 };

const snap = (cdp) =>
  cdp.evaluate(`(() => ({
    version: document.querySelector('meta[name="application-version"]')?.content ?? null,
    provider: window.chatDisplayPrefs?.read?.('provider', ''),
    keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length,
    body: (document.body.innerText || '').slice(0, 100),
  }))()`);

const sample = async (cdp) => {
  const composer = await readComposer(cdp);
  return {
    total: composer.images.length,
    uploading: composer.images.filter((x) => x.hasSpinner).length,
    failed: composer.images.filter((x) => x.staticLabel || (x.retryLabel && x.retryLabel !== '删除')).length,
    done: composer.images.filter((x) => !x.hasSpinner && !x.staticLabel && (!x.retryLabel || x.retryLabel === '删除')).length,
    send: await readSendButton(cdp),
  };
};

const clickSend = (cdp) =>
  cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.getAttribute('aria-label') || '') === '发送');
    if (!b) return 'no-send';
    b.click();
    return 'clicked';
  })()`);

const clearComposer = async (cdp) => {
  await cdp.evaluate(`(() => { const root = document.querySelector('[data-chat-composer]') || document.body; [...root.querySelectorAll('button[aria-label="删除"]')].forEach((b) => b.click()); return true; })()`);
  await sleep(350);
};
const clickLabel = (cdp, label) =>
  cdp.evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].filter((x) => x.offsetParent).find((x) => (x.getAttribute('aria-label') || '') === ${JSON.stringify(label)});
    if (!b) return false;
    b.click();
    return true;
  })()`);

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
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
  void (async () => {
    try {
      if (cfg.delayMs) await sleep(cfg.delayMs);
      await cdp.send('Fetch.fulfillRequest', {
        requestId,
        responseCode: cfg.status,
        responseHeaders: [
          { name: 'Content-Type', value: 'application/json' },
          { name: 'Access-Control-Allow-Origin', value: '*' },
          { name: 'Access-Control-Allow-Headers', value: '*' },
        ],
        body: Buffer.from(JSON.stringify({ type: 'error', error: { type: 'synthetic', message: cfg.message } })).toString('base64'),
      });
    } catch {}
  })();
});
try {
  result.before = await snap(cdp);
  realKey = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '')`);
  realKeyHash = createHash('sha256').update(realKey).digest('hex');
  await cdp.evaluate(`window.DeepSeekAndroid.setApiKey('${FAKE_KEY}')`);
  await cdp.reload();
  await sleep(1000);
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*anthropic/v1/files*', requestStage: 'Request' }] });

  // 一次加 10 个文件
  const files = [`${FIX}/vr-tiny.png`, ...Array.from({ length: 9 }, (_, i) => `${FIX}/vr-tiny-${i + 2}.png`)];
  const t0 = Date.now();
  await injectFiles(cdp, files, { inputIndex: 2 });
  const timeline = [];
  let clicked = false;
  for (let i = 0; i < 40; i += 1) {
    await sleep(250);
    const state = await sample(cdp);
    timeline.push({ t: Date.now() - t0, ...state });
    if (!clicked && Date.now() - t0 > 600) {
      clicked = true;
      const c1 = await clickSend(cdp);
      await sleep(120);
      const c2 = await clickSend(cdp);
      timeline.push({ t: Date.now() - t0, event: 'double-click-send-during-upload', c1, c2 });
    }
    if (state.total === 10 && state.uploading === 0 && i > 8) break;
  }
  result.batch10 = { timeline, final: await sample(cdp), toasts: await readToasts(cdp) };

  // 上传中删除卡片
  await clearComposer(cdp);
  synthetic = { status: 503, message: 'Service Unavailable', delayMs: 3000 };
  await injectFiles(cdp, [`${FIX}/vr-tiny-5.png`], { inputIndex: 2 });
  await sleep(500);
  const beforeDelete = await sample(cdp);
  const deleted = await cdp.evaluate(`(() => { const root = document.querySelector('[data-chat-composer]') || document.body; const b = root.querySelector('button[aria-label="删除"]'); if (!b) return false; b.click(); return true; })()`);
  await sleep(1200);
  const afterDelete = await sample(cdp);
  await sleep(3500);
  const afterDeleteLater = await sample(cdp);
  result.deleteMidUpload = { beforeDelete, deleted, afterDelete, afterDeleteLater, console: cdp.consoleLines.slice(-10) };

  // 上传中切会话再切回
  synthetic = { status: 503, message: 'Service Unavailable', delayMs: 2500 };
  await injectFiles(cdp, [`${FIX}/vr-tiny-6.png`, `${FIX}/vr-tiny-7.png`], { inputIndex: 2 });
  await sleep(400);
  const beforeSwitch = await sample(cdp);
  await clickLabel(cdp, '打开边栏');
  await sleep(700);
  const opened = await cdp.evaluate(`(() => {
    const item = [...document.querySelectorAll('div[class*=item]')].find((el) => el.offsetParent && (el.textContent || '').trim().length > 1 && String(el.className).indexOf('section') < 0);
    if (!item) return null;
    const title = (item.textContent || '').trim().slice(0, 24);
    item.click();
    return title;
  })()`);
  await sleep(1500);
  const inOther = await sample(cdp);
  await clickLabel(cdp, '开启新对话');
  await sleep(600);
  const backHome = await sample(cdp);
  await sleep(3500);
  const settled = await sample(cdp);
  result.switchSession = { beforeSwitch, opened, inOther, backHome, settled };
  await cdp.send('Fetch.disable').catch(() => {});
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
      result.afterRestore = await snap(cdp);
    }
  } catch (error) {
    result.restoreError = String(error && error.message);
  }
  cdp.close();
}
writeFileSync(join(OUT, 's6-4610-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
