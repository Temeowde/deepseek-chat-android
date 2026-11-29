/*
 * 4.6.50 性能补测：
 *  A. 聊天 512 条会话滚动 5s（与 4.6.32 基准对比）；
 *  B. 抽屉 744 行滚动 4s + content-visibility 正确性验证（滚到底、点最后几行、无空白/点不到）；
 * 只读，不改用户数据。
 */
import { writeFileSync } from 'node:fs';
import { adb, appPid, forwardToApp, connect, sleep, PKG } from './pr-lib.mjs';

const TARGET_SESSION = 'off_8da29379-e9d9-418f-82d9-2ac20f2025ac'; // 512 条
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
        const now = performance.now(); const dt = now - last; last = now;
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
      const f = this.frames.slice(); const sorted = f.slice().sort((a, b) => a - b);
      const avg = f.length ? f.reduce((a, b) => a + b, 0) / f.length : null;
      return { frames: f.length, avgMs: avg && +avg.toFixed(2), p50: sorted.length ? sorted[Math.floor(sorted.length * 0.5)] : null,
        p95: sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : null, maxMs: sorted.length ? sorted[sorted.length - 1] : null,
        over33: f.filter((x) => x > 33.4).length, over50: f.filter((x) => x > 50).length, over100: f.filter((x) => x > 100).length,
        fps: avg ? +(1000 / avg).toFixed(1) : null,
        histogram: { '<=16.7': f.filter((x) => x <= 16.7).length, '16.7-33.4': f.filter((x) => x > 16.7 && x <= 33.4).length, '33.4-50': f.filter((x) => x > 33.4 && x <= 50).length, '50-100': f.filter((x) => x > 50 && x <= 100).length, '>100': f.filter((x) => x > 100).length },
        lts: this.lts.slice(), ltsCount: this.lts.length, ltsTotal: this.lts.reduce((a, b) => a + b.dur, 0), ltsTop: this.lts.slice().sort((a, b) => b.dur - a.dur).slice(0, 5).map((x) => x.dur) };
    },
  };
  return 'ok';
})()`;

const reload = async () => {
  try { await cdp.send('Page.reload', {}); } catch {}
  const t = Date.now();
  for (;;) {
    try { if (await cdp.evaluate(`!!document.querySelector('textarea') && !!window.chatDisplayPrefs`)) break; } catch {}
    if (Date.now() - t > 25000) throw new Error('reload 超时');
    await sleep(250);
  }
  await sleep(900);
  await cdp.evaluate(INSTALL);
};
const heap = async () => { try { const r = await cdp.send('Runtime.getHeapUsage', {}); return r.result ? +(r.result.usedSize / 1048576).toFixed(2) : null; } catch { return null; } };
const gfx = () => {
  try {
    const text = adb('shell', 'dumpsys gfxinfo', PKG);
    const pick = (re) => (re.exec(text) || [])[1];
    return { frames: pick(/Total frames rendered:\s*(\d+)/), janky: pick(/Janky frames:\s*(\d+)/), jankyPct: pick(/Janky frames:\s*\d+\s*\(([\d.]+)%\)/),
      p50: pick(/50th percentile:\s*(\d+ms)/), p90: pick(/90th percentile:\s*(\d+ms)/), p95: pick(/95th percentile:\s*(\d+ms)/), p99: pick(/99th percentile:\s*(\d+ms)/),
      slowUi: pick(/Number Slow UI thread:\s*(\d+)/), slowDraw: pick(/Number Slow issue draw commands:\s*(\d+)/), deadlineMissed: pick(/Number Frame deadline missed:\s*(\d+)/) };
  } catch { return null; }
};
const gfxReset = () => { try { adb('shell', 'dumpsys gfxinfo', PKG, 'reset'); } catch {} };

const runScroll = async (name, { x, y, seconds = 5, speed = 2200, direction = 'up', selector = '[data-chat-scroll]' } = {}) => {
  await cdp.evaluate(`window.__sp.start()`);
  const hb = await heap();
  const nodesBefore = await cdp.evaluate(`document.getElementsByTagName('*').length`);
  const stProbe = `(() => { const el = document.querySelector(${JSON.stringify(selector)}); return el ? { scrollTop: Math.round(el.scrollTop), scrollH: el.scrollHeight } : null; })()`;
  const stBefore = await cdp.evaluate(stProbe);
  gfxReset();
  const t0 = Date.now();
  const distance = Math.round(speed) * (direction === 'up' ? 1 : -1);
  const calls = Math.max(1, Math.round((seconds * 1000) / 1000));
  const results = [];
  for (let i = 0; i < calls; i += 1) {
    const r = await cdp.send('Input.synthesizeScrollGesture', { x, y, yDistance: distance, speed, gestureSourceType: 'touch', repeatCount: 0, repeatDelayMs: 0, interactionMarkerName: 'pr-scroll' }).catch((error) => ({ error: String(error.message || error) }));
    results.push(r.error ? r.error : 'ok');
  }
  const gestureMs = Date.now() - t0;
  const stats = await cdp.evaluate(`window.__sp.stop()`);
  const g = gfx();
  const ha = await heap();
  const nodesAfter = await cdp.evaluate(`document.getElementsByTagName('*').length`);
  const stAfter = await cdp.evaluate(stProbe);
  const rec = { name, gestureMs, calls, gestureResults: results, stats, gfx: g, heapBefore: hb, heapAfter: ha, nodesBefore, nodesAfter, stBefore, stAfter };
  log(`scroll[${name}]: ${gestureMs}ms moved=${stBefore && stAfter ? stAfter.scrollTop - stBefore.scrollTop : '?'}px fps=${stats.fps} avg=${stats.avgMs} p95=${stats.p95} max=${stats.maxMs} >50=${stats.over50} longtasks=${stats.ltsCount}/${stats.ltsTotal}ms gfx janky=${g?.janky}/${g?.frames}(${g?.jankyPct}%) p99=${g?.p99} heap=${hb}->${ha}MB nodes=${nodesBefore}->${nodesAfter}`);
  return rec;
};

const results = { at: new Date().toISOString(), version: adb('shell', 'dumpsys package', PKG).match(/versionName=([\w.]+)/)?.[1] };

/* ---------- A. 聊天 512 条滚动 ---------- */
log('--- A. 聊天 512 条会话 ---');
await reload();
const t0 = Date.now();
await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /打开边栏/.test(x.getAttribute('aria-label'))); if (b) b.click(); return !!b; })()`);
await sleep(400);
await cdp.evaluate(`(() => { const row = document.querySelector('[data-session-id="${TARGET_SESSION}"]'); if (!row) return 'missing'; row.click(); return 'ok'; })()`);
const openMs = await cdp.evaluate(`(async () => {
  const t = performance.now();
  for (;;) {
    const sc = document.querySelector('[data-chat-scroll]');
    const drawer = document.querySelector('[class*="drawer-"]');
    const open = drawer && String(drawer.className).includes('drawerOpen');
    if (sc && !open) return Math.round(performance.now() - t);
    if (performance.now() - t > 15000) return -1;
    await new Promise((r) => requestAnimationFrame(r));
  }
})()`);
await sleep(600);
const chatInfo = await cdp.evaluate(`(() => {
  const sc = document.querySelector('[data-chat-scroll]');
  const r = sc ? sc.getBoundingClientRect() : null;
  return { openMs: ${openMs}, wallMs: ${Date.now() - t0}, scrollH: sc ? sc.scrollHeight : null, clientH: sc ? sc.clientHeight : null,
    scrollTop: sc ? Math.round(sc.scrollTop) : null, nodes: document.getElementsByTagName('*').length,
    rect: r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null };
})()`);
log('chat open:', JSON.stringify(chatInfo));
if (chatInfo.rect) {
  const [cx, cy, cw, ch] = chatInfo.rect;
  results.chatUp = await runScroll('chat-up', { x: Math.round(cx + cw / 2), y: Math.round(cy + ch / 2), seconds: 5, direction: 'up' });
  await sleep(500);
  results.chatDown = await runScroll('chat-down', { x: Math.round(cx + cw / 2), y: Math.round(cy + ch / 2), seconds: 5, direction: 'down' });
}
results.chatInfo = chatInfo;

/* ---------- B. 抽屉 744 行 ---------- */
log('--- B. 抽屉 744 行（content-visibility 验证）---');
await reload();
await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /打开边栏/.test(x.getAttribute('aria-label'))); if (b) b.click(); return !!b; })()`);
await sleep(500);
const drawerInfo = await cdp.evaluate(`(() => {
  const list = document.querySelector('.list-ac14ac');
  const rows = document.querySelectorAll('[data-session-id]');
  const r = list ? list.getBoundingClientRect() : null;
  const sample = Array.from(rows).slice(0, 3).concat(Array.from(rows).slice(-3)).map((el) => {
    const cs = getComputedStyle(el);
    const rc = el.getBoundingClientRect();
    return { id: el.dataset.sessionId.slice(0, 14), h: Math.round(rc.height), top: Math.round(rc.top),
      contentVisibility: cs.contentVisibility, containIntrinsicSize: cs.containIntrinsicSize, contain: cs.contain, text: (el.innerText || '').slice(0, 16) };
  });
  return { rows: rows.length, rect: r ? [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)] : null,
    scrollH: list ? list.scrollHeight : null, clientH: list ? list.clientHeight : null,
    nodes: document.getElementsByTagName('*').length, sample };
})()`);
log('drawerInfo:', JSON.stringify(drawerInfo));
results.drawerInfo = drawerInfo;

if (drawerInfo.rect) {
  const [rx, ry, rw, rh] = drawerInfo.rect;
  const x = Math.round(rx + rw / 2), y = Math.round(ry + rh / 2);
  results.drawerScroll = await runScroll('drawer', { x, y, seconds: 4, direction: 'down', selector: '.list-ac14ac' });

  // 滚到底 + 空白/可点性验证
  const bottomCheck = await cdp.evaluate(`(async () => {
    const list = document.querySelector('.list-ac14ac');
    const rows = Array.from(list.querySelectorAll('[data-session-id]'));
    list.scrollTop = list.scrollHeight;
    await new Promise((r) => setTimeout(r, 500));
    const last = rows[rows.length - 1];
    const lastRect = last.getBoundingClientRect();
    const firstVisibleIdx = rows.findIndex((el) => el.getBoundingClientRect().bottom > 120);
    // 视口每个采样点是否都落在某一行上（排除顶部/底部留白）
    const misses = [];
    for (let py = 130; py < 790; py += 40) {
      const hit = document.elementFromPoint(130, py);
      const row = hit && hit.closest ? hit.closest('[data-session-id]') : null;
      if (!row) misses.push(py);
    }
    const visibleRows = rows.filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > 120 && r.top < innerHeight; });
    const zeroHeight = visibleRows.filter((el) => el.getBoundingClientRect().height < 20).length;
    const emptyText = visibleRows.filter((el) => !(el.innerText || '').trim()).length;
    return {
      scrollTop: Math.round(list.scrollTop), maxScroll: Math.round(list.scrollHeight - list.clientHeight),
      lastRow: { id: last.dataset.sessionId, title: (last.innerText || '').split('\\n')[0], top: Math.round(lastRect.top), h: Math.round(lastRect.height) },
      visibleCount: visibleRows.length, zeroHeight, emptyText, missPoints: misses, firstVisibleIdx,
    };
  })()`);
  log('bottomCheck:', JSON.stringify(bottomCheck));
  results.drawerBottomCheck = bottomCheck;

  // 点最后一行，验证能进会话
  const clickCheck = async (which) => {
    const clicked = await cdp.evaluate(`(async () => {
      const list = document.querySelector('.list-ac14ac');
      const rows = Array.from(list.querySelectorAll('[data-session-id]')).filter((el) => (el.innerText || '').trim());
      const row = ${which === 'last' ? 'rows[rows.length - 1]' : 'rows[rows.length - 1 - Math.min(' + Number(which) + ', rows.length - 1)]'};
      if (!row) return { error: 'no-row' };
      const id = row.dataset.sessionId;
      const title = (row.innerText || '').split('\\n')[0];
      row.scrollIntoView({ block: 'center' });
      await new Promise((r) => setTimeout(r, 250));
      row.click();
      const t = performance.now();
      for (;;) {
        const drawer = document.querySelector('[class*="drawer-"]');
        const open = drawer && String(drawer.className).includes('drawerOpen');
        const sc = document.querySelector('[data-chat-scroll]');
        if (sc && !open) break;
        if (performance.now() - t > 12000) return { error: 'timeout', id, title };
        await new Promise((r) => requestAnimationFrame(r));
      }
      await new Promise((r) => setTimeout(r, 600));
      const header = document.querySelector('header');
      const body = document.body.innerText.slice(0, 300);
      return { id, title, openMs: Math.round(performance.now() - t), headerText: header ? (header.innerText || '').slice(0, 60) : null, bodyHead: body, hasChat: !!document.querySelector('[data-chat-scroll]') };
    })()`);
    log(`clickCheck(${which}):`, JSON.stringify(clicked));
    // 重开抽屉确认 active 行
    await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button[aria-label]')).find(x => /打开边栏/.test(x.getAttribute('aria-label'))); if (b) b.click(); return !!b; })()`);
    await sleep(500);
    const active = await cdp.evaluate(`(() => {
      const el = document.querySelector('.active-ff6fc9');
      return el ? { id: el.dataset.sessionId, title: (el.innerText || '').split('\\n')[0] } : null;
    })()`);
    await cdp.evaluate(`(() => { const w = document.querySelector('[class*="drawer-"]'); return w ? String(w.className) : null; })()`);
    log(`active(${which}):`, JSON.stringify(active));
    return { ...clicked, active };
  };
  results.clickLast = await clickCheck('last');
  results.clickPrev = await clickCheck(1); // 倒数第 2 行
}

await reload();
writeFileSync('scroll-v50.json', JSON.stringify(results, null, 2));
log('\n写入 scroll-v50.json');
cdp.close();
