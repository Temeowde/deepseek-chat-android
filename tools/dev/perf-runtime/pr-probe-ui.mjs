/* 交互探针：打开抽屉→设置→数据管理→备份，逐级 dump 可点元素与容器，用于编写测量脚本。仅 UI 状态变化。 */
import { appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';

if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp(); await sleep(250);
const cdp = await connect();

const dump = async (label) => {
  const out = await cdp.evaluate(`(() => {
    const vis = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
    const cont = ['.ds-keep-drawer','.ds-history','.ds-mobile-settings','.ds-pref-body','.ds-pref-content','[role="dialog"]','[class*="picker" i]','[class*="Picker"]','[class*="overlay" i]']
      .map((sel) => { const el = document.querySelector(sel); return { sel, present: !!el, cls: el ? String(el.className).slice(0,100) : null, rect: vis(el) }; });
    const rows = Array.from(document.querySelectorAll('button')).filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && Math.abs(r.x) < innerWidth + 10 && r.y > -10 && r.y < innerHeight;
    }).slice(0, 60).map((el) => ({
      cls: String(el.className).slice(0, 50),
      label: (el.getAttribute('aria-label') || el.innerText || '').replace(/\\n/g, ' ').slice(0, 40),
      rect: vis(el),
    }));
    return { cont, rows, url: location.href, bodyText: document.body.innerText.slice(0, 300) };
  })()`);
  console.log(`\n--- ${label} ---`);
  console.log(JSON.stringify(out, null, 1).slice(0, 4200));
};

// 1) 打开抽屉：顶部栏菜单按钮
const menu = await cdp.evaluate(`(() => {
  const btns = Array.from(document.querySelectorAll('button[aria-label]'));
  const b = btns.find(x => /展开|expand|菜单|menu|侧边|sidebar/i.test(x.getAttribute('aria-label')));
  if (b) { b.click(); return b.getAttribute('aria-label'); }
  // 兜底：header 里第一个按钮
  const h = document.querySelector('header');
  if (h) { const first = h.querySelector('button'); if (first) { first.click(); return 'header-first:' + (first.getAttribute('aria-label')||''); } }
  return null;
})()`);
console.log('menu clicked:', menu);
await sleep(500);
await dump('drawer open');

// 2) 点设置
await cdp.evaluate(`(() => { const b = document.querySelector('.ds-history-account') || document.querySelector('.ds-history-gear'); if (b) b.click(); return !!b; })()`);
await sleep(700);
await dump('settings open');

// 3) 点数据管理
await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('.ds-pref-row')).find(x => /数据管理|Data management/.test(x.getAttribute('aria-label') || x.innerText)); if (b) b.click(); return !!b; })()`);
await sleep(800);
await dump('data page');

cdp.close();
