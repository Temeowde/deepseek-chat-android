/*
 * 诊断：确认「页面脚本执行前覆盖 getApiKey」能否影响 settings store 的初始化。
 * 用「智能搜索」开关反推：store.apiKey 为空时点它应弹 toast「联网搜索需要 DeepSeek API Key」。
 */
import { connect, ensureForward, removeScript, sleep } from './vu-lib.mjs';

const source = `(() => {
  window.__vuT0 = performance.now();
  const KEY = '';
  const install = () => {
    const bridge = window.DeepSeekAndroid;
    if (!bridge) return false;
    try {
      Object.defineProperty(window, 'DeepSeekAndroid', {
        configurable: true,
        value: new Proxy(bridge, { get: (t, p) => (p === 'getApiKey' ? () => KEY : t[p]) }),
      });
      window.__vuInstallAt = performance.now();
      window.__vuReadyStateAtInstall = document.readyState;
      return window.DeepSeekAndroid.getApiKey() === KEY;
    } catch (e) { window.__vuPatchErr = String(e && e.message); return false; }
  };
  if (!install()) {
    let n = 0;
    const t = setInterval(() => { if (install() || ++n > 2000) clearInterval(t); }, 1);
  }
  document.addEventListener('DOMContentLoaded', () => { window.__vuDomContentLoaded = performance.now(); });
})();`;

await ensureForward();
const cdp = await connect();
await cdp.send('Page.enable');
const r = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source });
const id = r.result.identifier;
await cdp.reload();
await sleep(1500);
const out = {};
out.patch = await cdp.evaluate(`(() => ({
  t0: window.__vuT0 ?? null,
  installAt: window.__vuInstallAt ?? null,
  readyStateAtInstall: window.__vuReadyStateAtInstall ?? null,
  domContentLoaded: window.__vuDomContentLoaded ?? null,
  keyLen: String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length,
  patchErr: window.__vuPatchErr ?? null,
  textarea: !!document.querySelector('textarea'),
}))()`);
await cdp.evaluate(`(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => (b.getAttribute('aria-label') || '') === '智能搜索');
  if (btn) btn.click();
  return !!btn;
})()`);
for (let i = 0; i < 10; i += 1) {
  await sleep(150);
  const toasts = await cdp.evaluate(`[...document.querySelectorAll('[role=status]')].map((e) => (e.innerText || '').trim()).filter(Boolean)`);
  if (toasts.length) {
    out.searchToast = toasts;
    break;
  }
}
out.searchPressed = await cdp.evaluate(
  `(() => { const b = [...document.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || '') === '智能搜索'); return b ? b.getAttribute('aria-pressed') : null; })()`
);
await removeScript(cdp, id);
await cdp.reload();
await sleep(800);
out.restoredKeyLen = await cdp.evaluate(`String(window.DeepSeekAndroid?.getApiKey?.() ?? '').length`);
cdp.close();
console.log(JSON.stringify(out, null, 2));
