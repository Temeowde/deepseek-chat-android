/*
 * 场景1：DeepSeek 通道 + 无 API Key，添加一张小图片。
 * 期望（4.6.4 源码）：acceptFiles 的 ensureAttachmentKey 直接拦截，toast「附件/识图需要 DeepSeek API Key」，
 * 附件不会进草稿，不发起上传请求。若这里出现「上传失败」卡片即为异常。
 *
 * 无 Key 状态用 CDP 在页面脚本执行前把 window.DeepSeekAndroid 包一层 Proxy（getApiKey 返回 ''），
 * 不修改原生 Keystore 里的真实 Key（测试后移除脚本并刷新，Key 长度恢复 35）。
 */
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  connect,
  ensureForward,
  injectFiles,
  installPatches,
  readComposer,
  readSendButton,
  readToasts,
  removeScript,
  screenshot,
  sleep,
} from './vu-lib.mjs';

const OUT = import.meta.dirname;
const result = { scenario: 'S1 DeepSeek 无 Key 加图片', version: null, toasts: [], net: [], composer: null, send: null };

const snapshot = (cdp) =>
  cdp.evaluate(`(() => ({
    appVersion: document.querySelector('meta[name="application-version"]')?.content ?? null,
    mainScript: [...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null,
    provider: window.chatDisplayPrefs?.read?.('provider', ''),
    keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length,
    search: window.chatDisplayPrefs?.read?.('search', null),
    href: location.href,
  }))()`);

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
result.before = await snapshot(cdp);

const scriptId = await installPatches(cdp, { keyOverride: '' });
await cdp.reload();
await sleep(900);
result.afterPatch = await snapshot(cdp);
result.patchErr = await cdp.evaluate('window.__vuPatchErr ?? null');

// 用真实 file input 注入一张小 PNG（走前端自身 onChange → acceptFiles）
result.injection = await injectFiles(cdp, ['/sdcard/Download/vr-fixtures/vr-tiny.png'], { inputIndex: 2 });

// 轮询 toast（最多 3s）
for (let i = 0; i < 15; i += 1) {
  await sleep(200);
  const toasts = await readToasts(cdp);
  if (toasts.length > 0) {
    result.toasts = toasts;
    break;
  }
}
result.toastsAfter3s = await readToasts(cdp);
result.composer = await readComposer(cdp);
result.send = await readSendButton(cdp);
result.net = await cdp.evaluate('window.__vuNet || []');
result.netAfterWait = await cdp.evaluate('window.__vuNet || []');
result.bodyText = await cdp.evaluate('(document.body.innerText || "").slice(0, 500)');
await screenshot(cdp, join(OUT, 'screenshots', 's1-nokey.png'));
result.screenshot = 'screenshots/s1-nokey.png';

// 恢复
await removeScript(cdp, scriptId);
await cdp.reload();
await sleep(800);
result.restored = await snapshot(cdp);
cdp.close();
writeFileSync(join(OUT, 's1-result.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
