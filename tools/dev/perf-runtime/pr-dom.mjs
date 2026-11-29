/* 只读 DOM 探针：列出可见/存在的关键容器与可点元素，帮助自动化导航。 */
import { appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';

if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp(); await sleep(250);
const cdp = await connect();

const out = await cdp.evaluate(`(() => {
  const sels = ['.ds-history','.sider-ac14ac','.listWrap-ac14ac','.list-ac14ac','.ds-mobile-settings','.ds-pref-row',
    '.ds-pref-body','[role="dialog"]','.ds-history-search','.ds-history-account','.ds-history-gear'];
  const found = {};
  for (const sel of sels) {
    const el = document.querySelector(sel);
    found[sel] = el ? {
      tag: el.tagName, cls: el.className.slice(0,120),
      rect: (() => { const r = el.getBoundingClientRect(); return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]; })(),
      attrs: Array.from(el.attributes).map(a => a.name + '=' + String(a.value).slice(0,80)),
      childCount: el.childElementCount,
    } : null;
  }
  // 顶部工具栏候选（position fixed/sticky 或前几个 button）
  const buttons = Array.from(document.querySelectorAll('button,[role="button"]')).slice(0, 60).map(el => {
    const r = el.getBoundingClientRect();
    return { cls: String(el.className).slice(0,60), label: (el.getAttribute('aria-label')||el.title||el.innerText||'').slice(0,40).replace(/\\n/g,' '),
      rect: [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)], visible: r.width>0&&r.height>0 };
  });
  // 页面顶层结构（body 的直接子节点 + #root 下前两层）
  const top = Array.from(document.body.children).map(el => el.tagName + '#' + el.id + '.' + String(el.className).slice(0,80));
  const rootKids = document.getElementById('root') ? Array.from(document.getElementById('root').children).map(el => el.tagName + '.' + String(el.className).slice(0,100)) : [];
  return { found, buttons, top, rootKids, innerSize: [innerWidth, innerHeight], dpr: devicePixelRatio };
})()`);
console.log(JSON.stringify(out, null, 2));
cdp.close();
