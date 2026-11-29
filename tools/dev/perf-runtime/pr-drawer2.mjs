/* 受控实验：reload 后从干净状态测抽屉打开 + DOM 规模。 */
import { appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();

await cdp.evaluate(`window.__mark = 'M1'; true`);
await cdp.send('Page.reload', {});
await sleep(1200);
for (let i = 0; i < 40; i += 1) {
  try { const ok = await cdp.evaluate(`!!document.querySelector('textarea')`); if (ok) break; } catch {}
  await sleep(250);
}
await sleep(800);
const state = await cdp.evaluate(`(() => {
  const d = document.querySelector('.ds-history');
  const wrap = document.querySelector('[class*="drawer-"]');
  const r = d ? d.getBoundingClientRect() : null;
  return {
    mark: window.__mark ?? null,
    nodes: document.getElementsByTagName('*').length,
    sessionRows: document.querySelectorAll('[data-session-id]').length,
    drawerCls: wrap ? String(wrap.className) : null,
    drawerRect: r ? [Math.round(r.x), Math.round(r.width)] : null,
    listChildren: document.querySelector('.list-ac14ac')?.childElementCount ?? null,
    textareas: document.querySelectorAll('textarea').length,
  };
})()`);
console.log('after reload:', JSON.stringify(state));

const res = await cdp.evaluate(`(async () => {
  const t0 = performance.now();
  const before = { nodes: document.getElementsByTagName('*').length, rows: document.querySelectorAll('[data-session-id]').length };
  const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /打开边栏|expand/i.test(x.getAttribute('aria-label')));
  if (!b) return { error: 'no-menu-button' };
  b.click();
  const lts = [];
  const obs = new PerformanceObserver((list) => { for (const e of list.getEntries()) lts.push(Math.round(e.duration)); });
  try { obs.observe({ entryTypes: ['longtask'] }); } catch (e) {}
  const r = await new Promise((resolve) => {
    const start = performance.now();
    const tick = () => {
      const wrap = document.querySelector('[class*="drawer-"]');
      const cls = wrap ? String(wrap.className) : '';
      if (cls.includes('drawerOpen')) { requestAnimationFrame(() => requestAnimationFrame(() => resolve(performance.now()))); return; }
      if (performance.now() - start > 3000) { resolve(-1); return; }
      requestAnimationFrame(tick);
    };
    tick();
  });
  obs.disconnect();
  await new Promise((res2) => setTimeout(res2, 300));
  return {
    openMs: r < 0 ? -1 : Math.round(r - t0),
    longtasks: lts,
    before,
    after: { nodes: document.getElementsByTagName('*').length, rows: document.querySelectorAll('[data-session-id]').length },
  };
})()`);
console.log('drawer open:', JSON.stringify(res));

await sleep(500);
const afterOpen = await cdp.evaluate(`(() => ({
  nodes: document.getElementsByTagName('*').length,
  rows: document.querySelectorAll('[data-session-id]').length,
  drawerChildren: document.querySelector('[class*="drawer-"]')?.childElementCount,
  listKids: document.querySelector('.list-ac14ac')?.childElementCount,
  heapKB: performance.memory ? Math.round(performance.memory.usedJSHeapSize/1024) : -1,
}))()`);
console.log('afterOpen:', JSON.stringify(afterOpen));
cdp.close();
