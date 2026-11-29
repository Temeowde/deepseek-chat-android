/* 4.6.12（实际安装包）补测：不支持图片改为“按扩展名拦截、不依赖 MIME”的验证。 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { connect, ensureForward, readComposer, readToasts, sleep } from './vu-lib.mjs';

const OUT = import.meta.dirname;
const result = { cases: [] };
const requests = [];

const pollToasts = async (cdp, { timeout = 2500 } = {}) => {
  const seen = new Set();
  const started = Date.now();
  while (Date.now() - started < timeout) {
    (await readToasts(cdp)).forEach((t) => seen.add(t));
    if (seen.size) return [...seen];
    await sleep(100);
  }
  return [...seen];
};

const inject = (cdp, { name, type, content }) =>
  cdp.evaluate(`(() => {
    const el = document.querySelectorAll('input[type=file]')[2];
    const file = new File([${JSON.stringify(content)}], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} });
    const dt = new DataTransfer();
    dt.items.add(file);
    el.files = dt.files;
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return { name: file.name, size: file.size, type: file.type };
  })()`);

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
await cdp.send('Network.enable');
cdp.on('Network.requestWillBeSent', (params) => {
  const url = params.request?.url ?? '';
  if (/deepseek\.com/.test(url)) requests.push({ url, method: params.request?.method });
});
try {
  result.version = await cdp.evaluate(`document.querySelector('meta[name="application-version"]')?.content ?? null`);
  result.mainScript = await cdp.evaluate(`[...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null`);
  const cases = [
    { id: 'svg+octet-stream', name: 'mime-svg.svg', type: 'application/octet-stream', content: '<svg xmlns="http://www.w3.org/2000/svg"></svg>' },
    { id: 'bmp+octet-stream', name: 'mime-bmp.bmp', type: 'application/octet-stream', content: 'BM' + 'B'.repeat(52) },
    { id: 'bmp+text/plain', name: 'mime-bmp2.bmp', type: 'text/plain', content: 'BM' + 'C'.repeat(52) },
    { id: 'tiff+octet-stream', name: 'mime-tiff.tiff', type: 'application/octet-stream', content: 'II*\u0000' + 'D'.repeat(48) },
  ];
  for (const item of cases) {
    const filesBefore = requests.filter((x) => /\/files/.test(x.url)).length;
    const injected = await inject(cdp, item);
    const toasts = await pollToasts(cdp);
    await sleep(300);
    const composer = await readComposer(cdp);
    result.cases.push({
      id: item.id,
      inject: injected,
      toasts,
      composer,
      filesRequests: requests.filter((x) => /\/files/.test(x.url)).length - filesBefore,
    });
  }
  result.body = await cdp.evaluate('(document.body.innerText || "").slice(0, 200)');
} finally {
  cdp.close();
}
writeFileSync(join(OUT, 'mime-4612-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
