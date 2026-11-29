/*
 * 页面打开耗时测量（4.6.x 新增/加重页面）：
 *   抽屉 → 设置 → 数据管理 → 自定义 API / 备份 / 导出选择页
 * 每次测量前 reload 页面复位，点击用页面内 performance.now() 计时，
 * 以「元素出现 + 连续两帧 rAF」作为用户看到内容的时间点；同时收集 longtask / 堆 / 节点数 / gfxinfo 抖动。
 */
import { writeFileSync } from 'node:fs';
import { adb, appPid, forwardToApp, connect, sleep, median, PKG } from './pr-lib.mjs';

const ITER = Number(process.env.ITER || 3);
const log = (...a) => console.log(...a);

if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();

const HELPERS = `(() => {
  if (window.__pr) return 'exists';
  window.__pr = {
    lts: [], obs: null, obsErr: null,
    startLT() {
      this.lts = [];
      try { if (this.obs) this.obs.disconnect(); } catch (e) {}
      this.obs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) this.lts.push({ start: Math.round(e.startTime), dur: Math.round(e.duration), name: e.name });
      });
      try { this.obs.observe({ entryTypes: ['longtask'] }); } catch (e) { this.obsErr = String(e); }
    },
    stopLT() { try { if (this.obs) this.obs.disconnect(); } catch (e) {} return this.lts.slice(); },
    heapKB() { return performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1024) : -1; },
    nodes() { return document.getElementsByTagName('*').length; },
    waitFor(fn, timeout) {
      timeout = timeout || 12000;
      return new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(Math.round(performance.now()))));
        };
        try { if (fn()) { finish(); return; } } catch (e) {}
        const mo = new MutationObserver(() => { try { if (fn()) { mo.disconnect(); finish(); } } catch (e) {} });
        mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true });
        let alive = true;
        const poll = () => {
          if (!alive || done) return;
          try { if (fn()) { finish(); return; } } catch (e) {}
          requestAnimationFrame(poll);
        };
        requestAnimationFrame(poll);
        setTimeout(() => { alive = false; mo.disconnect(); if (!done) { done = true; resolve(-1); } }, timeout);
      });
    },
    frames(ms) {
      return new Promise((resolve) => {
        const out = { n: 0, sum: 0, max: 0, over50: 0 };
        let last = performance.now(), t0 = last;
        const tick = () => {
          const now = performance.now();
          const dt = now - last;
          last = now;
          if (dt > 0 && dt < 1000) { out.n++; out.sum += dt; if (dt > out.max) out.max = dt; if (dt > 50) out.over50++; }
          if (now - t0 < ms) requestAnimationFrame(tick);
          else resolve({ frames: out.n, avgMs: out.n ? +(out.sum / out.n).toFixed(2) : null, maxMs: +out.max.toFixed(1), over50: out.over50, spanMs: Math.round(now - t0) });
        };
        requestAnimationFrame(tick);
      });
    },
  };
  return 'ok';
})()`;

const reload = async () => {
  try { await cdp.send('Page.reload', { ignoreCache: false }); } catch {}
  const t = Date.now();
  for (;;) {
    try {
      const ok = await cdp.evaluate(`!!document.querySelector('textarea') && !!window.chatDisplayPrefs && document.readyState !== 'loading'`);
      if (ok) break;
    } catch {}
    if (Date.now() - t > 20000) throw new Error('reload 后页面未就绪');
    await sleep(250);
  }
  await sleep(600); // 等首屏渲染/同步稳定
  await cdp.evaluate(HELPERS);
};

/** 一步：找元素 → 点击 → 等待可见 → 收集指标。返回 {ms, lts, ...}。 */
async function step({ name, finder, predicate, extra = '', settleMs = 300 }) {
  const expression = `(async () => {
    __pr.startLT();
    const before = { heapKB: __pr.heapKB(), nodes: __pr.nodes() };
    const t0 = performance.now();
    const found = (() => { try { return ${finder}; } catch (e) { return null; } })();
    if (!found) { return { error: 'finder-not-found', lts: __pr.stopLT() }; }
    try { found.click(); } catch (e) { return { error: 'click-failed:' + String(e), lts: __pr.stopLT() }; }
    const appearedAt = await __pr.waitFor(() => { try { return ${predicate}; } catch (e) { return false; } });
    const settle = await __pr.frames(${settleMs});
    const lts = __pr.stopLT();
    return {
      t0: Math.round(t0),
      ms: appearedAt < 0 ? -1 : Math.round(appearedAt - t0),
      settle,
      lts: lts.filter((x) => x.dur >= 50),
      ltsCount: lts.filter((x) => x.dur >= 50).length,
      ltsTotal: lts.filter((x) => x.dur >= 50).reduce((a, b) => a + b.dur, 0),
      ltsTop: lts.slice().sort((a, b) => b.dur - a.dur).slice(0, 5).map((x) => x.dur),
      before,
      after: { heapKB: __pr.heapKB(), nodes: __pr.nodes() },
      ${extra}
    };
  })()`;
  const t = Date.now();
  let gfxResetOk = true;
  try { adb('shell', 'dumpsys gfxinfo', PKG, 'reset'); } catch { gfxResetOk = false; }
  const result = await cdp.evaluate(expression);
  const wallMs = Date.now() - t;
  let heap = null;
  try {
    const usage = await cdp.send('Runtime.getHeapUsage', {});
    heap = usage.result ? { usedMB: +(usage.result.usedSize / 1048576).toFixed(2), totalMB: +(usage.result.totalSize / 1048576).toFixed(2), embedderMB: +(usage.result.embedderHeapUsedSize / 1048576).toFixed(2) } : null;
  } catch {}
  await sleep(250);
  let gfx = null;
  try {
    const text = adb('shell', 'dumpsys gfxinfo', PKG);
    const pick = (re) => (re.exec(text) || [])[1];
    gfx = {
      frames: pick(/Total frames rendered:\s*(\d+)/),
      janky: pick(/Janky frames:\s*(\d+)/),
      jankyPct: pick(/Janky frames:\s*\d+\s*\(([\d.]+)%\)/),
      p99: pick(/99th percentile:\s*(\d+ms)/),
      p95: pick(/95th percentile:\s*(\d+ms)/),
      maxFrame: pick(/(\d+)ms=\d+\s*$/m),
      slowUi: pick(/Number Slow UI thread:\s*(\d+)/),
      slowDraw: pick(/Number Slow issue draw commands:\s*(\d+)/),
    };
  } catch {}
  const record = { name, wallMs, gfxResetOk, heap, ...result, gfx };
  log(`${name}: ${record.error ? 'ERR ' + record.error : record.ms + 'ms'} longtasks=${record.ltsCount ?? '-'}/${record.ltsTotal ?? '-'}ms heap=${heap?.usedMB ?? '-'}MB nodes=${record.before?.nodes}->${record.after?.nodes} frames=${record.settle?.frames}/${record.settle?.avgMs}ms gfx=${gfx?.janky}/${gfx?.frames}`);
  return record;
}

const records = [];
for (let i = 1; i <= ITER; i += 1) {
  log(`\n=== ITER ${i} ===`);
  await reload();
  const base = await cdp.evaluate(`({ heapKB: window.__pr.heapKB(), nodes: window.__pr.nodes(), lts: window.__pr.stopLT() })`);
  const iterRec = { iter: i, at: new Date().toISOString(), base };
  log(`base: heap=${base.heapKB}KB nodes=${base.nodes}`);

  iterRec.drawer = await step({
    name: 'drawer',
    finder: `Array.from(document.querySelectorAll('button[aria-label]')).find(b => /打开边栏|expand/i.test(b.getAttribute('aria-label')))`,
    predicate: `(() => { const w = document.querySelector('[class*="drawer-"]'); return !!w && String(w.className).includes('drawerOpen'); })()`,
    extra: `drawerRows: document.querySelectorAll('.ds-history [data-session-id]').length`,
    settleMs: 350,
  });

  iterRec.settings = await step({
    name: 'settings',
    finder: `(document.querySelector('.ds-history-account') || document.querySelector('.ds-history-gear'))`,
    predicate: `(() => { const p = document.querySelector('.ds-mobile-settings'); if (!p) return false; const r = p.getBoundingClientRect(); return r.width > 300 && (p.innerText || '').includes('数据管理'); })()`,
    extra: `prefRows: document.querySelectorAll('.ds-pref-row').length`,
    settleMs: 400,
  });

  iterRec.dataPage = await step({
    name: 'dataPage',
    finder: `Array.from(document.querySelectorAll('.ds-pref-row')).find(b => (b.innerText || '').replace(/\\s+/g, ' ').includes('数据管理'))`,
    predicate: `(() => { const b = document.querySelector('.ds-pref-body'); return !!b && (b.innerText || '').includes('导出历史对话'); })()`,
    extra: `dataRows: document.querySelectorAll('[class*="dataRow"]').length`,
    settleMs: 400,
  });

  iterRec.dataApi = await step({
    name: 'dataApi',
    finder: `Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').replace(/\\s+/g, ' ').trim() === '自定义 API')`,
    predicate: `(() => { const b = document.querySelector('.ds-pref-body[data-view="dataApi"]'); return !!b && (b.innerText || '').length > 20; })()`,
    extra: `providerPanelText: (document.querySelector('.ds-pref-body')?.innerText || '').slice(0, 120)`,
    settleMs: 500,
  });

  // 返回数据管理
  await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button')).find(x => (x.getAttribute('aria-label') || '') === '返回'); if (b) b.click(); return !!b; })()`);
  await sleep(500);

  iterRec.dataBackup = await step({
    name: 'dataBackup',
    finder: `Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').replace(/\\s+/g, ' ').trim() === '备份')`,
    predicate: `(() => { const b = document.querySelector('.ds-pref-body[data-view="dataBackup"]'); return !!b && (b.innerText || '').length > 20; })()`,
    extra: `backupText: (document.querySelector('.ds-pref-body')?.innerText || '').slice(0, 200)`,
    settleMs: 600,
  });

  // 返回数据管理
  await cdp.evaluate(`(() => { const b = Array.from(document.querySelectorAll('button')).find(x => (x.getAttribute('aria-label') || '') === '返回'); if (b) b.click(); return !!b; })()`);
  await sleep(500);

  iterRec.exportPicker = await step({
    name: 'exportPicker',
    finder: `Array.from(document.querySelectorAll('button')).find(b => (b.innerText || '').replace(/\\s+/g, ' ').includes('导出历史对话'))`,
    predicate: `(() => { const o = Array.from(document.body.querySelectorAll('[role="dialog"]')).find(el => (el.getAttribute('aria-label') || '') === '选择对话'); if (!o) return false; const rows = o.querySelectorAll('[class*="row-"]'); return rows.length > 0 && o.getBoundingClientRect().height > 300; })()`,
    extra: `picker: (() => { const o = document.querySelector('[role="dialog"][aria-label="选择对话"]'); if (!o) return null; const body = o.querySelector('[class*="body-"]'); const rows = o.querySelectorAll('[class*="row-"]'); return { rows: rows.length, bodyScrollH: body ? body.scrollHeight : null, bodyClientH: body ? body.clientHeight : null, text: (o.innerText || '').slice(0, 100) }; })()`,
    settleMs: 600,
  });

  // 额外：等 stats 载入完成后（idle 400-1500ms）再量一次堆/节点与滚动帧率
  await sleep(2200);
  iterRec.pickerAfterStats = await cdp.evaluate(`(() => {
    const o = document.querySelector('[role="dialog"][aria-label="选择对话"]');
    return { heapKB: __pr.heapKB(), nodes: __pr.nodes(), rows: o ? o.querySelectorAll('[class*="row-"]').length : 0,
      bodyScrollH: o ? (o.querySelector('[class*="body-"]')?.scrollHeight ?? null) : null,
      longtaskCountSinceOpen: __pr.lts.length };
  })()`);
  iterRec.pickerScroll = await cdp.evaluate(`(async () => {
    const o = document.querySelector('[role="dialog"][aria-label="选择对话"]');
    const body = o && o.querySelector('[class*="body-"]');
    if (!body) return { error: 'no-body' };
    const scroller = body.scrollHeight > body.clientHeight ? body : (o.querySelector('[class*="scroll"]') || body);
    __pr.startLT();
    const frames = await (async () => {
      const out = { n: 0, sum: 0, max: 0, over50: 0 };
      let last = performance.now(), t0 = last;
      const start = performance.now();
      let dir = 1;
      return await new Promise((resolve) => {
        const tick = () => {
          const now = performance.now();
          const dt = now - last; last = now;
          if (dt > 0 && dt < 1000) { out.n++; out.sum += dt; if (dt > out.max) out.max = dt; if (dt > 50) out.over50++; }
          scroller.scrollTop += 150 * dir;
          if (scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2) dir = -1;
          else if (scroller.scrollTop <= 2) dir = 1;
          if (now - t0 < 4000) requestAnimationFrame(tick); else resolve({ frames: out.n, avgMs: out.n ? +(out.sum / out.n).toFixed(2) : null, maxMs: +out.max.toFixed(1), over50: out.over50, scrollTop: Math.round(scroller.scrollTop), scrollH: scroller.scrollHeight });
        };
        requestAnimationFrame(tick);
      });
    })();
    const lts = __pr.stopLT().filter(x => x.dur >= 50);
    return { frames, ltsCount: lts.length, ltsTotal: lts.reduce((a,b)=>a+b.dur,0), ltsTop: lts.sort((a,b)=>b.dur-a.dur).slice(0,5).map(x=>x.dur), heapKB: __pr.heapKB(), nodes: __pr.nodes() };
  })()`);
  log(`picker afterStats: rows=${iterRec.pickerAfterStats.rows} heap=${iterRec.pickerAfterStats.heapKB}KB nodes=${iterRec.pickerAfterStats.nodes} scrollH=${iterRec.pickerAfterStats.bodyScrollH}`);
  log(`picker scroll4s: frames=${iterRec.pickerScroll.frames?.frames} avg=${iterRec.pickerScroll.frames?.avgMs}ms max=${iterRec.pickerScroll.frames?.maxMs} over50=${iterRec.pickerScroll.frames?.over50} longtasks=${iterRec.pickerScroll.ltsCount}/${iterRec.pickerScroll.ltsTotal}ms heap=${iterRec.pickerScroll.heapKB}KB`);

  // 清理：取消导出选择页 → 关闭设置 → 回到聊天（reload 下一轮会做）
  await cdp.evaluate(`(() => { const o = document.querySelector('[role="dialog"][aria-label="选择对话"]'); const b = o && o.querySelector('button[aria-label="取消"]'); if (b) b.click(); return !!b; })()`);
  await sleep(300);
  await cdp.evaluate(`(() => { if (window.closeMobileSettings) { window.closeMobileSettings(); return true; } return false; })()`);
  await sleep(300);
  records.push(iterRec);
  writeFileSync('pages-runs.json', JSON.stringify(records, null, 2));
}

// 汇总（取中位数）
const keys = ['drawer', 'settings', 'dataPage', 'dataApi', 'dataBackup', 'exportPicker'];
const summary = {};
for (const k of keys) {
  const vals = records.map((r) => r[k]).filter(Boolean);
  summary[k] = {
    ms: vals.map((v) => v.ms),
    msMedian: median(vals.map((v) => v.ms)),
    longtasks: vals.map((v) => v.ltsCount),
    longtaskTotal: vals.map((v) => v.ltsTotal),
    ltsTop: vals.map((v) => v.ltsTop),
    heapDeltaKB: vals.map((v) => (v.after && v.before ? v.after.heapKB - v.before.heapKB : null)),
    nodeDelta: vals.map((v) => (v.after && v.before ? v.after.nodes - v.before.nodes : null)),
    usedHeapMB: vals.map((v) => (v.heap ? v.heap.usedMB : null)),
    settleAvgMs: vals.map((v) => (v.settle ? v.settle.avgMs : null)),
  };
}
writeFileSync('pages-summary.json', JSON.stringify({ summary, records }, null, 2));
log('\n=== SUMMARY ===');
for (const k of keys) {
  log(`${k}: ms=[${summary[k].ms.join(', ')}] median=${summary[k].msMedian} | longtasks=[${summary[k].longtasks.join(', ')}] total=[${summary[k].longtaskTotal.join(', ')}] | heapΔ=[${summary[k].heapDeltaKB.join(', ')}]KB nodeΔ=[${summary[k].nodeDelta.join(', ')}]`);
}
cdp.close();
