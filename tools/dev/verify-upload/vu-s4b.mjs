/*
 * 场景4 复核：用真实 PDF（设备上的 207KB 扫描/文档）验证自定义通道的 PDF 本地解析。
 * 前一次用脚本手拼的极简 PDF 解析失败，需确认是夹具问题还是功能问题。
 * 同时验证 .docx（本地解析支持）与 .doc（不支持，应拦下）。也不改 Key。
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ensureForward, injectFiles, readComposer, readToasts, screenshot, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const FIX = '/sdcard/Download/vr-fixtures';
const MOCK = 'http://127.0.0.1:11434';
const result = {};

const snapshot = (cdp) =>
  cdp.evaluate(`(() => ({
    version: document.querySelector('meta[name="application-version"]')?.content ?? null,
    provider: window.chatDisplayPrefs?.read?.('provider', ''),
    custom: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
    keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length,
    textarea: !!document.querySelector('textarea'),
    body: (document.body.innerText || '').slice(0, 150),
  }))()`);

async function typeText(cdp, text) {
  return cdp.evaluate(`(() => {
    const ta = document.querySelector('textarea');
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, ${JSON.stringify(text)});
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return ta.value;
  })()`);
}
async function clickSend(cdp) {
  return cdp.evaluate(`(() => {
    const buttons = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
    const send = buttons.find((b) => (b.getAttribute('aria-label') || '') === '发送');
    if (!send) return 'no-send';
    send.click();
    return 'clicked';
  })()`);
}
async function waitReply(cdp, { timeout = 25000 } = {}) {
  const started = Date.now();
  for (;;) {
    const text = await cdp.evaluate('(document.body.innerText || "")');
    if (/MOCK-REPLY|没能读取出文字|上传失败/.test(text)) return { text: text.slice(-1000), elapsed: Date.now() - started };
    if (Date.now() - started > timeout) return { timeout: true, text: text.slice(-1000), elapsed: Date.now() - started };
    await sleep(250);
  }
}
async function waitComposerDone(cdp, { timeout = 12000 } = {}) {
  const started = Date.now();
  for (;;) {
    const composer = await readComposer(cdp);
    const items = [...composer.images, ...composer.cards];
    if (items.length > 0 && !items.some((item) => item.hasSpinner)) return { composer, elapsed: Date.now() - started };
    if (Date.now() - started > timeout) return { composer, timeout: true, elapsed: Date.now() - started };
    await sleep(200);
  }
}
const mockReset = () => fetch(`${MOCK}/_reset`, { method: 'POST' }).then((r) => r.text());
const mockStats = () => fetch(`${MOCK}/_stats`).then((r) => r.json());

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
try {
  result.before = await snapshot(cdp);
  await cdp.evaluate(
    `window.CustomAndroid.saveConfig(JSON.stringify({ name: 'vr-mock', baseUrl: '${MOCK}/v1', model: 'mock-model', apiKey: '' }))`
  );
  await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'custom')`);
  await sleep(200);
  await cdp.reload();
  await sleep(1000);
  result.afterReload = await snapshot(cdp);

  // 新对话
  await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '开启新对话'); if (b) b.click(); return true; })()`);
  await sleep(600);

  // 4a：真实 PDF
  await mockReset();
  result.pdfInjection = await injectFiles(cdp, [`${FIX}/vr-real.pdf`], { inputIndex: 2 });
  result.pdfComposer = await waitComposerDone(cdp);
  result.pdfToasts = await readToasts(cdp);
  await typeText(cdp, 'VR真实PDF本地解析测试');
  await clickSend(cdp);
  result.pdfReply = await waitReply(cdp, { timeout: 30000 });
  await sleep(800);
  const statsPdf = await mockStats();
  result.pdfMock = statsPdf.requests.map((item) => ({ bodyLen: item.bodyLen, hasDocumentText: item.hasDocumentText, snippets: item.documentSnippets, preview: item.preview.slice(0, 500) }));
  result.pdfMockTotal = statsPdf.total;
  await screenshot(cdp, join(OUT, 'screenshots', 's4b-real-pdf.png'));

  // 4b：.docx（本地解析支持，若夹具存在）
  const hasDocx = await import('node:fs').then((fs) => fs.existsSync(join(OUT, 'fixtures', 'vr-note.docx')));
  if (hasDocx) {
    await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '开启新对话'); if (b) b.click(); return true; })()`);
    await sleep(600);
    await mockReset();
    result.docxInjection = await injectFiles(cdp, [`${FIX}/vr-note.docx`], { inputIndex: 2 });
    result.docxComposer = await waitComposerDone(cdp);
    await typeText(cdp, 'VR DOCX 本地解析测试');
    await clickSend(cdp);
    result.docxReply = await waitReply(cdp, { timeout: 30000 });
    await sleep(700);
    const statsDocx = await mockStats();
    result.docxMock = statsDocx.requests.map((item) => ({ bodyLen: item.bodyLen, hasDocumentText: item.hasDocumentText, preview: item.preview.slice(0, 400) }));
  }
  result.finalBody = await cdp.evaluate('(document.body.innerText || "").slice(-700)');
} finally {
  try {
    await cdp.evaluate(`(() => { try { window.CustomAndroid.clear(); } catch (e) {} return true; })()`);
    await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'deepseek')`);
    await sleep(200);
    await cdp.reload();
    await sleep(900);
    result.restored = await snapshot(cdp);
  } catch (error) {
    result.restoreError = String(error && error.message);
  }
  cdp.close();
}
writeFileSync(join(OUT, 's4b-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
