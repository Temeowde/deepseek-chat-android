/*
 * 大列表滚动测量：
 *  A. 大会话（消息最多，512 条）——打开耗时、DOM 规模、CDP Input.synthesizeScrollGesture 连续滚动 ~5s 的
 *     rAF 帧间隔 / longtask / 堆 / 节点 / gfxinfo 抖动；
 *  B. 抽屉会话列表（744 条，无虚拟化）——同口径滚动 4s；
 * 数据只读，不改会话内容。
 */
import { writeFileSync } from 'node:fs';
import { adb, appPid, forwardToApp, connect, sleep, median, PKG } from './pr-lib.mjs';

const TARGET_SESSION = process.env.SESSION_ID || 'off_8da29379-e9d9-418f-82d9-2ac20f2025ac'; // 512 条消息
const log = (...a) => console.log(...a);

if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();

const INSTALL = `(() => {
  if (window.__sp) return 'exists';
  window.__sp = {
    frames: [], lts: [], running: false,
    start() {
      this.frames = []; this.lts = []; this.running = true;
      let last = performance.now();
      const tick = () => {
        if (!this.running) return;
        const now = performance.now();
        const dt = now - last;
        last = now;
        if (dt > 0 && dt < 2000) this.frames.push(Math.round(dt * 10) / 10);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      try { this.obs && this.obs.disconnect(); } catch (e) {}
      this.obs = new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.duration >= 50) this.lts.push({ start: Math.round(e.startTime), dur: Math.round(e.duration) }); });
      try { this.obs.observe({ entryTypes: ['longtask'] }); } catch (e) {}
    },
    stop() {
      this.running = false;
      try { this.obs && this.obs.disconnect(); } catch (e) {}
      const f = this.frames.slice();
      const sorted = f.slice().sort((a, b) => a - b);
      const avg = f.length ? f.reduce((a, b) => a + b, 0) / f.length : null;
      const p50 = sorted.length ? sorted[Math.floor(sorted.length * 0.5)] : null;
      const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : null;
      const over33 = f.filter((x) => x > 33.4).length;
      const over50 = f.filter((x) => x > 50).length;
      const over100 = f.filter((x) => x > 100).length;
      return {
        frames: f.length, avgMs: avg && +avg.toFixed(2), p50, p95, maxMs: sorted.length ? sorted[sorted.length - 1] : null,
        over33, over50, over100,
        fps: avg ? +(1000 / avg).toFixed(1) : null,
        histogram: { '<=16.7': f.filter((x) => x <= 16.7).length, '16.7-33.4': f.filter((x) => x > 16.7 && x <= 33.4).length, '33.4-50': f.filter((x) => x > 33.4 && x <= 50).length, '50-100': f.filter((x) => x > 50 && x <= 100).length, '>100': f.filter((x) => x > 100).length },
        lts: this.lts.slice(), ltsCount: this.lts.length, ltsTotal: this.lts.reduce((a, b) => a + b.dur, 0),
        ltsTop: this.lts.slice().sort((a, b) => b.dur - a.dur).slice(0, 5).map((x) => x.dur),
      };
    },
  };
  return 'ok';
})()`;

const reload = async () => {
  try { await cdp.send('Page.reload', {}); } catch {}
  const t = Date.now();
  for (;;) {
    try { if (await cdp.evaluate(`!!document.querySelector('textarea') && !!window.chatDisplayPrefs`)) break; } catch {}
    if (Date.now() - t > 20000) throw new Error('reload 超时');
    await sleep(250);
  }
  await sleep(800);
  await cdp.evaluate(INSTALL);
};

const heap = async () => {
  try { const r = await cdp.send('Runtime.getHeapUsage', {}); return r.result ? { usedMB: +(r.result.usedSize / 1048576).toFixed(2), totalMB: +(r.result.totalSize / 1048576).toFixed(2) } : null; } catch { return null; }
};
const gfx = () => {
  try {
    const text = adb('shell', 'dumpsys gfxinfo', PKG);
    const pick = (re) => (re.exec(text) || [])[1];
    return {
      frames: pick(/Total frames rendered:\s*(\d+)/), janky: pick(/Janky frames:\s*(\d+)/), jankyPct: pick(/Janky frames:\s*\d+\s*\(([\d.]+)%\)/),
      p50: pick(/50th percentile:\s*(\d+ms)/), p90: pick(/90th percentile:\s*(\d+ms)/), p95: pick(/95th percentile:\s*(\d+ms)/), p99: pick(/99th percentile:\s*(\d+ms)/),
      slowUi: pick(/Number Slow UI thread:\s*(\d+)/), slowDraw: pick(/Number Slow issue draw commands:\s*(\d+)/), deadlineMissed: pick(/Number Frame deadline missed:\s*(\d+)/),
      highInputLatency: pick(/Number High input latency:\s*(\d+)/), missedVsync: pick(/Number Missed Vsync:\s*(\d+)/),
    };
  } catch { return null; }
};
const gfxReset = () => { try { adb('shell', 'dumpsys gfxinfo', PKG, 'reset'); } catch {} };

const openSession = async (sessionId) => {
  const t0 = Date.now();
  await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /打开边栏/.test(x.getAttribute('aria-label'))); if (b) b.click(); return !!b; })()`);
  await sleep(400);
  const clicked = await cdp.evaluate(`(() => { const row = document.querySelector('[data-session-id="${sessionId}"]'); if (!row) return 'row-missing'; row.click(); return 'ok'; })()`);
  if (clicked !== 'ok') throw new Error('会话行点击失败: ' + clicked);
  const appeared = await cdp.evaluate(`(async () => {
    const t = performance.now();
    for (;;) {
      const scroller = document.querySelector('[data-chat-scroll]');
      const drawer = document.querySelector('[class*="drawer-"]');
      const drawerOpen = drawer && String(drawer.className).includes('drawerOpen');
      const msgs = scroller ? scroller.querySelectorAll('[data-message-id], [class*="message-"], [class*="messageRow"]').length : 0;
      if (scroller && !drawerOpen && msgs > 0) return Math.round(performance.now() - t);
      if (performance.now() - t > 15000) return -1;
      await new Promise((r) => requestAnimationFrame(r));
    }
  })()`);
  await sleep(700);
  return { openMs: appeared, wallMs: Date.now() - t0 };
};

const results = { target: TARGET_SESSION, at: new Date().toISOString() };

// ---------- A. 大会话 ----------
log('--- A. 大会话滚动 ---');
await reload();
const openA = await openSession(TARGET_SESSION);
const infoA = await cdp.evaluate(`(() => {
  const scrollers = Array.from(document.querySelectorAll('*')).filter((el) => el.scrollHeight > el.clientHeight + 200 && el.clientHeight > 300)
    .map((el) => ({ cls: String(el.className).slice(0, 70), tag: el.tagName, scrollH: el.scrollHeight, clientH: el.clientHeight, scrollTop: Math.round(el.scrollTop) }))
    .sort((a, b) => b.scrollH - a.scrollH).slice(0, 5);
  const main = scrollers[0];
  const target = Array.from(document.querySelectorAll('*')).find((el) => String(el.className) && el.scrollHeight === main?.scrollH && el.clientHeight === main?.clientH);
  const msgLike = document.querySelectorAll('[data-message-id], [class*="message-"]').length;
  return { url: location.href, title: document.title, bodyTextHead: document.body.innerText.slice(0, 160), scrollers,
    nodeCount: document.getElementsByTagName('*').length, msgLike, hasSplash: !!document.getElementById('boot-splash') };
})()`);
log('open:', JSON.stringify(openA), 'scrollers:', JSON.stringify(infoA.scrollers[0]), 'nodes:', infoA.nodeCount, 'msgLike:', infoA.msgLike);

// 用聊天消息容器做手势（MessageList：data-chat-scroll）
const scrollTarget = await cdp.evaluate(`(() => {
  const el = document.querySelector('[data-chat-scroll]');
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { selector: '[data-chat-scroll]', x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), scrollH: el.scrollHeight, clientH: el.clientHeight, scrollTop: Math.round(el.scrollTop), cls: String(el.className).slice(0, 60) };
})()`);
log('scrollTarget:', JSON.stringify(scrollTarget));

const runScroll = async (name, { x, y, seconds = 5, speed = 2200, direction = 'up', selector = '[data-chat-scroll]' } = {}) => {
  await cdp.evaluate(`window.__sp.start()`);
  const hb = await heap();
  const nodesBefore = await cdp.evaluate(`document.getElementsByTagName('*').length`);
  const stProbe = `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el ? { scrollTop: Math.round(el.scrollTop), scrollH: el.scrollHeight } : null; })()`;
  const stBefore = await cdp.evaluate(stProbe);
  gfxReset();
  const t0 = Date.now();
  // 一次 gesture 的位移 = speed * 单次时长；repeatCount 铺满 seconds
  const perCallMs = 1000;
  const distance = Math.round((speed * perCallMs) / 1000) * (direction === 'up' ? 1 : -1);
  const calls = Math.max(1, Math.round((seconds * 1000) / perCallMs));
  const gestureResults = [];
  for (let i = 0; i < calls; i += 1) {
    const r = await cdp.send('Input.synthesizeScrollGesture', {
      x, y, yDistance: distance, speed, gestureSourceType: 'touch', repeatCount: 0, repeatDelayMs: 0, interactionMarkerName: 'pr-scroll',
    }).catch((error) => ({ error: String(error.message || error) }));
    gestureResults.push(r.error ? r.error : 'ok');
  }
  const gestureMs = Date.now() - t0;
  const stats = await cdp.evaluate(`window.__sp.stop()`);
  const g = gfx();
  const ha = await heap();
  const nodesAfter = await cdp.evaluate(`document.getElementsByTagName('*').length`);
  const stAfter = await cdp.evaluate(stProbe);
  const rec = { name, gestureMs, calls, gestureResults, stats, gfx: g, heapBefore: hb, heapAfter: ha, nodesBefore, nodesAfter, stBefore, stAfter };
  log(`scroll[${name}]: ${gestureMs}ms moved=${stBefore && stAfter ? stAfter.scrollTop - stBefore.scrollTop : '?'}px fps=${stats.fps} avg=${stats.avgMs} p95=${stats.p95} max=${stats.maxMs} >50=${stats.over50} longtasks=${stats.ltsCount}/${stats.ltsTotal}ms gfx janky=${g?.janky}/${g?.frames}(${g?.jankyPct}%) p99=${g?.p99} heap=${hb?.usedMB}->${ha?.usedMB}MB nodes=${nodesBefore}->${nodesAfter}`);
  return rec;
};

if (scrollTarget) {
  // 先滚到历史（若在底部则向上），再向下；两个方向都测
  results.chatUp = await runScroll('chat-up(v1)', scrollTarget);
  await sleep(500);
  results.chatDown = await runScroll('chat-down(v2)', { ...scrollTarget, direction: 'down' });
} else {
  results.chatUp = { error: 'no-scroll-container' };
}
results.chatInfo = { open: openA, info: infoA, scrollTarget };

// ---------- B. 抽屉列表（744 条）----------
log('--- B. 抽屉列表滚动 ---');
await reload();
await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /打开边栏/.test(x.getAttribute('aria-label'))); if (b) b.click(); return !!b; })()`);
await sleep(500);
const drawerInfo = await cdp.evaluate(`(() => {
  const list = document.querySelector('.list-ac14ac');
  const rows = document.querySelectorAll('[data-session-id]').length;
  const r = list ? list.getBoundingClientRect() : null;
  return { rows, rect: r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null, scrollH: list ? list.scrollHeight : null, clientH: list ? list.clientHeight : null, nodes: document.getElementsByTagName('*').length };
})()`);
log('drawerInfo:', JSON.stringify(drawerInfo));
if (drawerInfo.rect) {
  const [rx, ry, rw, rh] = drawerInfo.rect;
  results.drawerScroll = await runScroll('drawer', { x: Math.round(rx + rw / 2), y: Math.round(ry + rh / 2), seconds: 4, speed: 2200, direction: 'down', selector: '.list-ac14ac' });
}
results.drawerInfo = drawerInfo;

// 清理：关闭抽屉（再点一次菜单按钮不会关；reload 复位）
await reload();
writeFileSync('scroll-runs.json', JSON.stringify(results, null, 2));
log('\n写入 scroll-runs.json');
cdp.close();
