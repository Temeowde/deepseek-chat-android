/* 探针：抽屉容器结构/变换（打开前后）。 */
import { appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();
const snap = () => cdp.evaluate(`(() => {
  const hist = Array.from(document.querySelectorAll('.ds-history')).map(el => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return { n: el.childElementCount, rect: [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)], transform: cs.transform, transition: cs.transition.slice(0,60), parentCls: String(el.parentElement.className).slice(0,80) }; });
  const drawerLike = Array.from(document.body.querySelectorAll('*')).filter(el => /drawer|sider|keep/i.test(String(el.className))).slice(0, 12).map(el => { const r = el.getBoundingClientRect(); return { cls: String(el.className).slice(0,60), rect: [Math.round(r.x),Math.round(r.width)] }; });
  return { hist, drawerLike, rows: document.querySelectorAll('[data-session-id]').length };
})()`);
const before = await snap();
const clicked = await cdp.evaluate(`(() => {
  const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /打开边栏|expand/i.test(x.getAttribute('aria-label')));
  if (b) { b.dispatchEvent(new MouseEvent('pointerdown', {bubbles:true})); b.click(); return b.getAttribute('aria-label'); }
  return null;
})()`);
await sleep(700);
const after = await snap();
console.log('clicked:', clicked);
console.log('before:', JSON.stringify(before, null, 1));
console.log('after:', JSON.stringify(after, null, 1));
cdp.close();
