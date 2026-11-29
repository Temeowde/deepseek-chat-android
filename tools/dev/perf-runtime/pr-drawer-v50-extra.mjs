/* 4.6.50 补充：抽屉滚动第二组样本（冷/热各一次）+ 中段空壳会话点击对照（证明“对话加载失败”与 content-visibility 无关）。 */
import { adb, appPid, forwardToApp, connect, sleep, PKG } from './pr-lib.mjs';
const log = (...a) => console.log(...a);
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();

const INSTALL = `(() => { if (window.__sp) return 'exists'; window.__sp = { frames: [], lts: [], running: false,
  start() { this.frames = []; this.lts = []; this.running = true; let last = performance.now();
    const tick = () => { if (!this.running) return; const now = performance.now(); const dt = now - last; last = now; if (dt > 0 && dt < 2000) this.frames.push(Math.round(dt * 10) / 10); requestAnimationFrame(tick); };
    requestAnimationFrame(tick); try { this.obs && this.obs.disconnect(); } catch (e) {}
    this.obs = new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.duration >= 50) this.lts.push(Math.round(e.duration)); }); try { this.obs.observe({ entryTypes: ['longtask'] }); } catch (e) {} },
  stop() { this.running = false; try { this.obs && this.obs.disconnect(); } catch (e) {}
    const f = this.frames.slice(); const s = f.slice().sort((a, b) => a - b); const avg = f.length ? f.reduce((a, b) => a + b, 0) / f.length : null;
    return { frames: f.length, avgMs: avg && +avg.toFixed(2), p50: s.length ? s[Math.floor(s.length*0.5)] : null, p95: s.length ? s[Math.floor(s.length*0.95)] : null, maxMs: s.length ? s[s.length-1] : null, over33: f.filter(x=>x>33.4).length, over50: f.filter(x=>x>50).length, over100: f.filter(x=>x>100).length, fps: avg ? +(1000/avg).toFixed(1) : null, lts: this.lts }; } }; return 'ok'; })()`;
const gfx = () => { try { const t = adb('shell', 'dumpsys gfxinfo', PKG); const p = (re) => (re.exec(t) || [])[1]; return { frames: p(/Total frames rendered:\s*(\d+)/), janky: p(/Janky frames:\s*(\d+)/), jankyPct: p(/Janky frames:\s*\d+\s*\(([\d.]+)%\)/), p95: p(/95th percentile:\s*(\d+ms)/), p99: p(/99th percentile:\s*(\d+ms)/) }; } catch { return null; } };

const openDrawer = async () => {
  await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /打开边栏/.test(x.getAttribute('aria-label'))); if (b) b.click(); return !!b; })()`);
  await sleep(600);
};

async function drawerScroll(label, { fromTop = true } = {}) {
  await openDrawer();
  if (fromTop) await cdp.evaluate(`(() => { const l = document.querySelector('.list-ac14ac'); if (l) l.scrollTop = 0; return true; })()`);
  await sleep(500);
  await cdp.evaluate(`window.__sp.start()`);
  try { adb('shell', 'dumpsys gfxinfo', PKG, 'reset'); } catch {}
  const t0 = Date.now();
  const st0 = await cdp.evaluate(`(() => { const l = document.querySelector('.list-ac14ac'); return l ? { st: Math.round(l.scrollTop), sh: l.scrollHeight } : null; })()`);
  for (let i = 0; i < 4; i += 1) {
    await cdp.send('Input.synthesizeScrollGesture', { x: 130, y: 420, yDistance: -2200, speed: 2200, gestureSourceType: 'touch' }).catch(() => {});
  }
  const ms = Date.now() - t0;
  const stats = await cdp.evaluate(`window.__sp.stop()`);
  const g = gfx();
  const st1 = await cdp.evaluate(`(() => { const l = document.querySelector('.list-ac14ac'); return l ? { st: Math.round(l.scrollTop), sh: l.scrollHeight } : null; })()`);
  log(`[${label}] ${ms}ms moved=${st1 && st0 ? st1.st - st0.st : '?'} scrollH=${st0?.sh}->${st1?.sh} fps=${stats.fps} avg=${stats.avgMs} p95=${stats.p95} max=${stats.maxMs} >50=${stats.over50} longtasks=${stats.lts.length}/${stats.lts.reduce((a,b)=>a+b,0)}ms gfx janky=${g?.janky}/${g?.frames}(${g?.jankyPct}%) p99=${g?.p99}`);
  // 关闭抽屉
  await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /打开边栏/.test(x.getAttribute('aria-label'))); if (b) b.click(); return !!b; })()`);
  await sleep(400);
  return { label, ms, st0, st1, stats, gfx: g };
}

const res = {};
await cdp.send('Page.reload', {}); await sleep(2500);
for (let i = 0; i < 40; i += 1) { try { if (await cdp.evaluate(`!!document.querySelector('textarea')`)) break; } catch {} await sleep(250); }
await sleep(900);
await cdp.evaluate(INSTALL);
res.cold = await drawerScroll('cold');
res.warm = await drawerScroll('warm');
// 第四次：滚到底后点击中段空壳（验证错误与 content-visibility 无关）
await openDrawer();
await cdp.evaluate(`(() => { const l = document.querySelector('.list-ac14ac'); l.scrollTop = Math.round(l.scrollHeight * 0.5); return true; })()`);
await sleep(900);
const midTarget = await cdp.evaluate(`(() => {
  const l = document.querySelector('.list-ac14ac');
  const rows = Array.from(l.querySelectorAll('[data-session-id]'));
  const vis = rows.filter(el => { const r = el.getBoundingClientRect(); return r.bottom > 130 && r.top < 700; });
  const el = vis[Math.floor(vis.length / 2)];
  const r = el.getBoundingClientRect();
  return { id: el.dataset.sessionId, title: (el.innerText || '').split('\\n')[0], x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), visible: vis.length, blank: vis.filter(v => !(v.innerText||'').trim()).length };
})()`);
log('midTarget:', JSON.stringify(midTarget));
await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: midTarget.x, y: midTarget.y, button: 'left', clickCount: 1 });
await sleep(60);
await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: midTarget.x, y: midTarget.y, button: 'left', clickCount: 1 });
await sleep(2200);
res.midClick = await cdp.evaluate(`(() => {
  const w = document.querySelector('[class*="drawer-"]');
  return { drawerOpen: w ? String(w.className).includes('drawerOpen') : null, bodyHead: (document.body.innerText || '').slice(0, 120), loadFailed: (document.body.innerText || '').includes('对话加载失败'), hasChat: !!document.querySelector('[data-chat-scroll]') };
})()`);
log('midClick:', JSON.stringify(res.midClick));
// 回 512 会话，保持页面状态正常
await openDrawer();
await cdp.evaluate(`(() => { const l = document.querySelector('.list-ac14ac'); l.scrollTop = 0; const row = document.querySelector('[data-session-id="off_8da29379-e9d9-418f-82d9-2ac20f2025ac"]'); if (row) row.click(); return !!row; })()`);
await sleep(1500);
import('node:fs').then((fs) => fs.writeFileSync('drawer-v50-extra.json', JSON.stringify(res, null, 2)));
cdp.close();
log('done');
