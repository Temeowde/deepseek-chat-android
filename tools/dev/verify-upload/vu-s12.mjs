/*
 * 场景1（DeepSeek + 无 Key）与场景2（DeepSeek + 假 Key 真发 401）。
 *
 * 关键状态准备：通过原生桥 clearApiKey()/setApiKey(fake) 改键，再 reload 让 settings store 读到新状态，
 * 这样测的是「用户真的没配 Key / 配了错误 Key」时的真实前端行为。
 * 真实 Key 只在本进程内保留，finally 里 setApiKey 还原并用 SHA-256 校验（不打印、不落盘）。
 */
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  connect,
  ensureForward,
  injectFiles,
  readComposer,
  readSendButton,
  readToasts,
  screenshot,
  sleep,
} from './vu-lib.mjs';

const OUT = import.meta.dirname;
const FAKE_KEY = 'sk-invalid-upload-test';
const results = { version: null, s1: {}, s2: {}, realKeyRestored: null };

const snapshot = (cdp) =>
  cdp.evaluate(`(() => ({
    appVersion: document.querySelector('meta[name="application-version"]')?.content ?? null,
    mainScript: [...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null,
    provider: window.chatDisplayPrefs?.read?.('provider', ''),
    keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length,
    href: location.href,
    textarea: !!document.querySelector('textarea'),
  }))()`);

const keyHash = (cdp) =>
  cdp.evaluate(`(async () => {
    const key = String(window.DeepSeekAndroid?.getApiKey?.() ?? '');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
  })()`);

const waitForToasts = async (cdp, { timeout = 4000 } = {}) => {
  const started = Date.now();
  for (;;) {
    const toasts = await readToasts(cdp);
    if (toasts.length > 0) return toasts;
    if (Date.now() - started > timeout) return [];
    await sleep(150);
  }
};

const waitCardFailure = async (cdp, { timeout = 15000 } = {}) => {
  const started = Date.now();
  for (;;) {
    const composer = await readComposer(cdp);
    const failed = composer.images.find((item) => item.staticLabel || item.retryLabel && item.retryLabel !== '删除');
    const uploading = composer.images.find((item) => item.hasSpinner);
    if (failed) return { composer, elapsed: Date.now() - started };
    if (!uploading && composer.images.length === 0) return { composer, elapsed: Date.now() - started };
    if (Date.now() - started > timeout) return { composer, elapsed: Date.now() - started, timeout: true };
    await sleep(200);
  }
};

const getNet = (cdp) => cdp.evaluate('window.__vuNet || []');

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
let realKey = null;
let realKeyHash = null;
let injected = false;

try {
  results.before = await snapshot(cdp);
  results.version = results.before.appVersion;
  realKey = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '')`);
  realKeyHash = createHash('sha256').update(realKey).digest('hex');
  results.realKeyLen = realKey.length;

  // 先验证「写入→读回」链路可用，确保 finally 能还原
  const roundTrip = await cdp.evaluate(`(() => {
    const bridge = window.DeepSeekAndroid;
    const real = bridge.getApiKey();
    bridge.setApiKey(real);
    return String(bridge.getApiKey()) === String(real);
  })()`);
  results.restoreRoundTripOk = roundTrip;
  if (!roundTrip) throw new Error('原生 Key 写入回读校验失败，放弃改键测试');

  // ---------- 场景1：无 Key ----------
  await cdp.evaluate('window.DeepSeekAndroid.clearApiKey()');
  await cdp.reload();
  await sleep(900);
  results.s1.afterClear = await snapshot(cdp);
  injected = true;
  results.s1.injection = await injectFiles(cdp, ['/sdcard/Download/vr-fixtures/vr-tiny.png'], { inputIndex: 2 });
  results.s1.toasts = await waitForToasts(cdp, { timeout: 4000 });
  results.s1.composer = await readComposer(cdp);
  results.s1.send = await readSendButton(cdp);
  results.s1.net = await getNet(cdp);
  results.s1.bodyText = await cdp.evaluate('(document.body.innerText || "").slice(0, 400)');
  await screenshot(cdp, join(OUT, 'screenshots', 's1-nokey.png'));
  results.s1.screenshot = 'screenshots/s1-nokey.png';

  // 清掉草稿里可能添加的附件（无 Key 分支理论上没有），再进入场景2
  await cdp.evaluate(`(() => {
    const btns = [...document.querySelectorAll('[data-chat-composer] button[aria-label="删除"]')];
    btns.forEach((b) => b.click());
    return btns.length;
  })()`);
  await sleep(300);

  // ---------- 场景2：假 Key，真请求 api.deepseek.com 得 401 ----------
  await cdp.evaluate(`window.DeepSeekAndroid.setApiKey('${FAKE_KEY}')`);
  injected = false;
  await cdp.reload();
  await sleep(900);
  results.s2.afterSet = await snapshot(cdp);
  results.s2.injection = await injectFiles(cdp, ['/sdcard/Download/vr-fixtures/vr-tiny.png'], { inputIndex: 2 });
  results.s2.card = await waitCardFailure(cdp, { timeout: 20000 });
  results.s2.toasts = await readToasts(cdp);
  results.s2.send = await readSendButton(cdp);
  results.s2.net = await getNet(cdp);
  results.s2.titleAttr = await cdp.evaluate(`(() => {
    const img = document.querySelector('[data-chat-composer] img[alt]');
    const card = img && (img.closest('div[class*=attachment]') || img.parentElement);
    return card ? { title: card.getAttribute('title'), html: card.outerHTML.slice(0, 900) } : null;
  })()`);
  // 点发送：上传未完成/失败时不应发出消息
  const sendClick = await cdp.evaluate(`(() => {
    const buttons = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
    const send = buttons.find((b) => (b.getAttribute('aria-label') || '') === '发送');
    if (!send) return 'no-send';
    send.click();
    return 'clicked';
  })()`);
  await sleep(1200);
  results.s2.afterSendClick = {
    clicked: sendClick,
    send: await readSendButton(cdp),
    net: await getNet(cdp),
    bodyText: await cdp.evaluate('(document.body.innerText || "").slice(0, 500)'),
    sessionHint: await cdp.evaluate(`(() => ({ historyRows: document.querySelectorAll('[class*=history-item],[class*=session-row]').length, url: location.href }))()`),
  };
  await screenshot(cdp, join(OUT, 'screenshots', 's2-fakekey.png'));
  results.s2.screenshot = 'screenshots/s2-fakekey.png';
} finally {
  // ---------- 还原真实 Key ----------
  try {
    if (realKey !== null) {
      await cdp.evaluate(`window.DeepSeekAndroid.setApiKey(${JSON.stringify(realKey)})`);
      await cdp.reload();
      await sleep(900);
      const nowHash = await keyHash(cdp);
      results.realKeyRestored = nowHash === realKeyHash;
      results.afterRestore = await snapshot(cdp);
    }
  } catch (error) {
    results.restoreError = String(error && error.message);
  }
  cdp.close();
}

writeFileSync(join(OUT, 's12-result.json'), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
