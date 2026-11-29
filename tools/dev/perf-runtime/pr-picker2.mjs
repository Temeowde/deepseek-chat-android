/* 探针：导出选择页内部按钮/底部操作区。 */
import { appPid, forwardToApp, connect } from './pr-lib.mjs';
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();
const out = await cdp.evaluate(`(() => {
  const overlay = document.querySelector('[class*="overlay-_02889"]') || Array.from(document.body.querySelectorAll('*')).find(el => String(el.className).startsWith('overlay-') && el.getBoundingClientRect().width > 300);
  if (!overlay) return { overlay: false };
  const html = overlay.outerHTML;
  const buttons = Array.from(overlay.querySelectorAll('button')).slice(0, 20).map(b => ({ cls: String(b.className).slice(0,50), text: (b.innerText||'').replace(/\\n/g,'|').slice(0,40), aria: b.getAttribute('aria-label') }));
  const panelKids = Array.from(overlay.querySelector('.panel-_02889')?.children || []).map(el => ({ cls: String(el.className).slice(0,50), n: el.childElementCount, h: Math.round(el.getBoundingClientRect().height) }));
  return { overlay: true, classes: overlay.className, htmlHead: html.slice(0, 500), buttons, panelKids, text: (overlay.innerText||'').slice(-400) };
})()`);
console.log(JSON.stringify(out, null, 2));
cdp.close();
