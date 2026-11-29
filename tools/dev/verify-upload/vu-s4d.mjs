/* 诊断：自定义通道发 PDF 时本地解析失败，抓 console / 异步 chunk 加载 / 解析耗时。 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ensureForward, injectFiles, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const FIX = '/sdcard/Download/vr-fixtures';
const MOCK = 'http://127.0.0.1:11434';
const result = { console: [], assets: [], fail: [] };

const snap = (cdp) =>
  cdp.evaluate(`(() => ({
    version: document.querySelector('meta[name="application-version"]')?.content ?? null,
    provider: window.chatDisplayPrefs?.read?.('provider', ''),
    keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length,
    textarea: !!document.querySelector('textarea'),
    body: (document.body.innerText || '').slice(0, 120),
  }))()`);

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
await cdp.send('Network.enable');
cdp.on('Network.requestWillBeSent', (params) => {
  const url = params.request?.url ?? '';
  if (/\.js($|\?)/.test(url)) result.assets.push({ url: url.split('/').pop(), t: Date.now(), type: params.type });
});
cdp.on('Network.loadingFailed', (params) => result.fail.push({ id: params.requestId, error: params.errorText, t: Date.now() }));
try {
  result.before = await snap(cdp);
  await cdp.evaluate(
    `window.CustomAndroid.saveConfig(JSON.stringify({ name: 'vr-mock', baseUrl: '${MOCK}/v1', model: 'mock-model', apiKey: '' }))`
  );
  await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'custom')`);
  await sleep(200);
  await cdp.reload();
  await sleep(1000);
  await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '开启新对话'); if (b) b.click(); return true; })()`);
  await sleep(500);
  result.consoleBefore = cdp.consoleLines.slice(-10);
  const assetsBefore = result.assets.length;
  await injectFiles(cdp, [`${FIX}/vr-print.pdf`], { inputIndex: 2 });
  await sleep(700);
  await cdp.evaluate(`(() => { const ta = document.querySelector('textarea'); const s = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; s.call(ta, 'VR PDF 诊断'); ta.dispatchEvent(new Event('input', { bubbles: true })); return ta.value; })()`);
  const t0 = Date.now();
  await cdp.evaluate(`(() => { const b = [...document.querySelectorAll('button')].filter(x => x.offsetParent).find(x => (x.getAttribute('aria-label')||'') === '发送'); if (!b) return 'no-send'; b.click(); return 'clicked'; })()`);
  for (let i = 0; i < 40; i += 1) {
    await sleep(250);
    const text = await cdp.evaluate('(document.body.innerText || "")');
    if (/没能读取出文字|MOCK-REPLY/.test(text)) {
      result.failureText = text.slice(-500);
      result.parseWaitMs = Date.now() - t0;
      break;
    }
  }
  await sleep(600);
  result.assetsAfter = result.assets.slice(assetsBefore);
  result.console = cdp.consoleLines.slice(-60);
  // 手动在页面里试一次动态 import，确认 chunk 可加载
  result.dynamicImportProbe = await cdp.evaluate(`(async () => {
    const links = [...document.querySelectorAll('script[src]')].map((s) => s.src);
    const main = links.find((src) => /main\\.[0-9a-f]+\\.js$/.test(src));
    const guess = main.replace(/main\\.[0-9a-f]+\\.js$/, 'async/9991.847acf2f.js');
    try { await import(guess); return { ok: true, guess }; } catch (e) { return { ok: false, guess, error: String(e && e.message) }; }
  })()`);
} finally {
  try {
    await cdp.evaluate(`(() => { try { window.CustomAndroid.clear(); } catch (e) {} return true; })()`);
    await cdp.evaluate(`window.chatDisplayPrefs.save('provider', 'deepseek')`);
    await sleep(200);
    await cdp.reload();
    await sleep(900);
    result.restored = await snap(cdp);
  } catch (error) {
    result.restoreError = String(error && error.message);
  }
  cdp.close();
}
writeFileSync(join(OUT, 's4d-diagnose.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
