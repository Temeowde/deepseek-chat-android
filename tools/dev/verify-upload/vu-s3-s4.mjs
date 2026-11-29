/*
 * 场景3（自定义供应商 + 图片内联发送）与场景4（自定义供应商 + PDF/DOC/TXT 文本附件本地解析）。
 * 自定义供应商指向本机 mock（adb reverse 127.0.0.1:11434），请求体由 mock 记录，
 * 用于证明「图片走 base64 内联、PDF 本地解析成文本、没有 Files API 上传」。
 * 不改 Key（custom 通道内联不需要 Key），测完清空自定义配置、provider 还原 deepseek、删除测试会话。
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ensureForward, injectFiles, readComposer, readSendButton, readToasts, screenshot, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const FIX = '/sdcard/Download/vr-fixtures';
const MOCK = 'http://127.0.0.1:11434';
const result = { version: null, mockRequests: [], uploadsToDeepSeek: [], sessionsCreated: [] };

const mockReset = () => fetch(`${MOCK}/_reset`, { method: 'POST' }).then((r) => r.text());
const mockStats = () => fetch(`${MOCK}/_stats`).then((r) => r.json());

const snapshot = (cdp) =>
  cdp.evaluate(`(() => ({
    version: document.querySelector('meta[name="application-version"]')?.content ?? null,
    providerPref: window.chatDisplayPrefs?.read?.('provider', ''),
    providerLocal: localStorage.getItem('chat-demo:provider'),
    custom: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR:' + e.message; } })(),
    keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length,
    textarea: !!document.querySelector('textarea'),
    body: (document.body.innerText || '').slice(0, 200),
  }))()`);

async function waitComposerDone(cdp, { timeout = 12000 } = {}) {
  const started = Date.now();
  for (;;) {
    const composer = await readComposer(cdp);
    const items = [...composer.images, ...composer.cards];
    const busy = items.some((item) => item.hasSpinner);
    if (items.length > 0 && !busy) return { composer, elapsed: Date.now() - started };
    if (Date.now() - started > timeout) return { composer, elapsed: Date.now() - started, timeout: true };
    await sleep(200);
  }
}

async function waitReply(cdp, { timeout = 25000, expected = null } = {}) {
  const started = Date.now();
  for (;;) {
    const text = await cdp.evaluate('(document.body.innerText || "")');
    if (expected ? text.includes(expected) : /MOCK-REPLY|上传失败|失败|错误/.test(text)) {
      return { text: text.slice(-800), elapsed: Date.now() - started };
    }
    if (Date.now() - started > timeout) return { timeout: true, text: text.slice(-800), elapsed: Date.now() - started };
    await sleep(250);
  }
}

async function typeText(cdp, text) {
  return cdp.evaluate(`(() => {
    const ta = document.querySelector('textarea');
    if (!ta) return 'no-textarea';
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, ${JSON.stringify(text)});
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return ta.value;
  })()`);
}

async function clickSend(cdp, times = 1, gapMs = 60) {
  const out = [];
  for (let i = 0; i < times; i += 1) {
    out.push(
      await cdp.evaluate(`(() => {
        const buttons = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
        const send = buttons.find((b) => (b.getAttribute('aria-label') || '') === '发送');
        if (!send) return 'no-send';
        send.click();
        return 'clicked';
      })()`)
    );
    if (gapMs) await sleep(gapMs);
  }
  return out;
}

async function clearComposer(cdp) {
  await cdp.evaluate(`(() => {
    const root = document.querySelector('[data-chat-composer]') || document.body;
    [...root.querySelectorAll('button[aria-label="删除"]')].forEach((b) => b.click());
    return true;
  })()`);
  await sleep(300);
}

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
await cdp.send('Network.enable');
cdp.on('Network.requestWillBeSent', (params) => {
  const url = params.request?.url ?? '';
  if (/deepseek\.com/.test(url)) result.uploadsToDeepSeek.push({ url, method: params.request?.method, t: Date.now() });
});

try {
  result.before = await snapshot(cdp);
  result.version = result.before.version;
  await mockReset();

  // 配置自定义供应商（本机 mock），并切 provider=custom
  result.saveConfig = await cdp.evaluate(
    `window.CustomAndroid.saveConfig(JSON.stringify({ name: 'vr-mock', baseUrl: '${MOCK}/v1', model: 'mock-model', apiKey: '' }))`
  );
  result.afterSave = await snapshot(cdp);
  result.setProvider = await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'custom')`);
  await sleep(200);
  await cdp.reload();
  await sleep(1100);
  result.afterReload = await snapshot(cdp);

  // ---------- 场景3：图片（应内联，不上传） ----------
  result.s3Injection = await injectFiles(cdp, [`${FIX}/vr-tiny.png`], { inputIndex: 2 });
  result.s3Composer = await waitComposerDone(cdp);
  result.s3Toasts = await readToasts(cdp);
  await screenshot(cdp, join(OUT, 'screenshots', 's3-image-inline.png'));
  await typeText(cdp, 'VR图片内联测试 请回复');
  const s3send = await clickSend(cdp, 2, 80);
  result.s3Send = s3send;
  result.s3Reply = await waitReply(cdp, { expected: 'MOCK-REPLY' });
  await sleep(600);
  const stats3 = await mockStats();
  result.mockRequests = stats3.requests;
  result.s3MockTotal = stats3.total;
  await screenshot(cdp, join(OUT, 'screenshots', 's3-image-reply.png'));
  result.s3SessionBody = await cdp.evaluate('(document.body.innerText || "").slice(-900)');

  // 回到新对话
  await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '开启新对话'); if (b) b.click(); return true; })()`);
  await sleep(700);

  // ---------- 场景4a：PDF（本地解析成文本） ----------
  await mockReset();
  const beforeFiles = result.uploadsToDeepSeek.length;
  result.s4PdfInjection = await injectFiles(cdp, [`${FIX}/vr-report.pdf`], { inputIndex: 2 });
  result.s4PdfComposer = await waitComposerDone(cdp);
  result.s4PdfToasts = await readToasts(cdp);
  await typeText(cdp, 'VR PDF 文档测试');
  await clickSend(cdp, 1, 0);
  result.s4PdfReply = await waitReply(cdp, { expected: 'MOCK-REPLY' });
  await sleep(700);
  const statsPdf = await mockStats();
  result.s4PdfRequests = statsPdf.requests;
  result.s4PdfUploadsToDeepSeek = result.uploadsToDeepSeek.length - beforeFiles;
  await screenshot(cdp, join(OUT, 'screenshots', 's4-pdf-reply.png'));

  // ---------- 场景4b：.doc（只能走 DeepSeek，自定义通道应直接拦下） ----------
  await clearComposer(cdp);
  result.s4DocInjection = await injectFiles(cdp, [`${FIX}/vr-old.doc`], { inputIndex: 2 });
  result.s4DocToasts = await readToasts(cdp);
  result.s4DocComposer = await readComposer(cdp);

  // ---------- 场景4c：TXT（本地读取，不上传） ----------
  await clearComposer(cdp);
  await mockReset();
  result.s4TxtInjection = await injectFiles(cdp, [`${FIX}/vr-note.txt`], { inputIndex: 2 });
  result.s4TxtComposer = await waitComposerDone(cdp);
  await typeText(cdp, 'VR TXT 文档测试');
  await clickSend(cdp, 1, 0);
  result.s4TxtReply = await waitReply(cdp, { expected: 'MOCK-REPLY' });
  await sleep(700);
  const statsTxt = await mockStats();
  result.s4TxtRequests = statsTxt.requests;
  await screenshot(cdp, join(OUT, 'screenshots', 's4-txt-reply.png'));

  result.keyLenUnchanged = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length`);
  result.finalBody = await cdp.evaluate('(document.body.innerText || "").slice(-800)');
} finally {
  // 还原 provider/custom 配置
  try {
    await cdp.evaluate(`(() => { try { window.CustomAndroid.clear(); } catch (e) {} return true; })()`);
    await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'deepseek')`);
    await sleep(200);
    await cdp.reload();
    await sleep(1000);
    result.restored = await snapshot(cdp);
  } catch (error) {
    result.restoreError = String(error && error.message);
  }
  cdp.close();
}

writeFileSync(join(OUT, 's3-s4-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
