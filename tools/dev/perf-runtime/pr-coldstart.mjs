/*
 * 冷启动测量（3 次）：force-stop → am start -W → 尽快 CDP attach → 注入 PerformanceObserver(longtask, buffered)
 * → 等到启动后 15s 采集 longtask / navigation timing / paint / Performance.getMetrics / gfxinfo / logcat。
 * 只读测量，不改 App 数据。
 */
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { adb, appPid, forwardToApp, connect, sleep, median, parseAmStart, PKG, SERIAL, ADB, PORT } from './pr-lib.mjs';

const RUNS = Number(process.env.RUNS || 3);
const READY_WAIT_MS = Number(process.env.READY_WAIT_MS || 15000);
const OBS_TAG = 'perf-runtime';
const log = (...a) => console.log(...a);

async function waitPid(timeout = 10000) {
  const t = Date.now();
  for (;;) {
    const pid = appPid();
    if (pid) return pid;
    if (Date.now() - t > timeout) return null;
    await sleep(80);
  }
}

const INJECT = `(() => {
  if (window.__perfBoot) return 'already';
  const perf = { startedAt: performance.now(), timeOrigin: performance.timeOrigin, longtasks: [] };
  window.__perfBoot = perf;
  const push = (list) => {
    for (const e of list.getEntries()) {
      perf.longtasks.push({
        start: Math.round(e.startTime),
        dur: Math.round(e.duration),
        name: e.name,
        attribution: (e.attribution || []).map((a) => String(a.name || '') + '/' + String(a.containerType || '')).slice(0, 2),
      });
    }
  };
  try {
    new PerformanceObserver(push).observe({ entryTypes: ['longtask'], buffered: true });
    perf.observer = 'buffered';
  } catch (err) {
    try {
      new PerformanceObserver(push).observe({ entryTypes: ['longtask'] });
      perf.observer = 'plain';
    } catch (err2) { perf.observerError = String(err2); }
  }
  perf.splashPresent = !!document.getElementById('boot-splash');
  perf.readyState = document.readyState;
  return 'ok';
})()`;

const COLLECT = `(() => {
  const nav = performance.getEntriesByType('navigation')[0] || {};
  const paint = performance.getEntriesByType('paint').map((p) => ({ name: p.name, start: Math.round(p.startTime) }));
  const resource = performance.getEntriesByType('resource').map((r) => ({
    name: String(r.name).split('/').pop().slice(0, 48), start: Math.round(r.startTime), dur: Math.round(r.duration), size: r.transferSize,
  }));
  const timing = performance.timing || {};
  const boot = window.__perfBoot || {};
  const lts = boot.longtasks || [];
  const sum = lts.reduce((acc, x) => acc + x.dur, 0);
  const top = lts.slice().sort((a, b) => b.dur - a.dur).slice(0, 6);
  return {
    pageNow: Math.round(performance.now()),
    readyState: document.readyState,
    hasTextarea: !!document.querySelector('textarea'),
    nav: {
      type: nav.type, startTime: Math.round(nav.startTime || 0),
      responseStart: Math.round(nav.responseStart || 0),
      domInteractive: Math.round(nav.domInteractive || 0),
      domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
      loadEventEnd: Math.round(nav.loadEventEnd || 0),
      transferSize: nav.transferSize, encodedBodySize: nav.encodedBodySize,
    },
    legacyTiming: {
      responseEnd: Math.round((timing.responseEnd || 0) - (timing.navigationStart || 0)),
      domInteractive: Math.round((timing.domInteractive || 0) - (timing.navigationStart || 0)),
      domComplete: Math.round((timing.domComplete || 0) - (timing.navigationStart || 0)),
      loadEventEnd: Math.round((timing.loadEventEnd || 0) - (timing.navigationStart || 0)),
    },
    paint,
    longtask: { observer: boot.observer || null, observerError: boot.observerError || null, count: lts.length, totalMs: sum, top, all: lts },
    resources: { count: resource.length, slowest: resource.sort((a, b) => b.dur - a.dur).slice(0, 6), first: resource.sort((a, b) => a.start - b.start).slice(0, 5) },
    jsHeapMB: performance.memory ? +(performance.memory.usedJSHeapSize / 1048576).toFixed(1) : null,
    listeners: (() => { try { return performance.eventCounts ? Array.from(performance.eventCounts.entries()).reduce((a, [k, v]) => (a[k] = v, a), {}) : null; } catch (e) { return null; } })(),
    globals: { dsBootReady: typeof window.__dsBootReady, provider: localStorage.getItem('chat-demo:provider'), localBackup: localStorage.getItem('chat-demo:local-backup') },
  };
})()`;

async function perfMetrics(cdp) {
  try {
    await cdp.send('Performance.enable', {});
    const res = await cdp.send('Performance.getMetrics', {});
    const out = {};
    for (const m of res.result?.metrics || []) out[m.name] = m.value;
    return out;
  } catch (error) {
    return { error: String(error.message || error) };
  }
}

function gfxSummary() {
  try {
    const text = adb('shell', 'dumpsys gfxinfo', PKG);
    const pick = (re) => (re.exec(text) || [])[1];
    return {
      totalFrames: pick(/Total frames rendered:\s*(\d+)/),
      janky: pick(/Janky frames:\s*(\d+)/),
      jankyPct: pick(/Janky frames:\s*\d+\s*\(([\d.]+)%\)/),
      p50: pick(/50th percentile:\s*(\d+ms)/),
      p90: pick(/90th percentile:\s*(\d+ms)/),
      p95: pick(/95th percentile:\s*(\d+ms)/),
      p99: pick(/99th percentile:\s*(\d+ms)/),
      missedVsync: pick(/Number Missed Vsync:\s*(\d+)/),
      slowUi: pick(/Number Slow UI thread:\s*(\d+)/),
      slowDraw: pick(/Number Slow issue draw commands:\s*(\d+)/),
      deadlineMissed: pick(/Number Frame deadline missed:\s*(\d+)/),
      highInputLatency: pick(/Number High input latency:\s*(\d+)/),
    };
  } catch (error) {
    return { error: String(error.message || error) };
  }
}

const LOG_RE = /Chrome|chromium|WebView|ReactNativeJS|DSCHAT|AndroidRuntime|cr_|ActivityManager|boot/i;
const LEVEL_RE = /\b(E|F|W)\/|error|Error|FATAL|Exception|Uncaught/i;

async function runOnce(run) {
  log(`\n=== RUN ${run} ===`);
  adb('shell', 'am force-stop', PKG);
  await sleep(1500);
  try { adb('shell', 'dumpsys gfxinfo', PKG, 'reset'); } catch {}
  try { adb('shell', 'logcat', '-c'); } catch {}

  const lines = [];
  const logger = spawn(ADB, ['-s', SERIAL, 'logcat', '-v', 'threadtime'], { stdio: ['ignore', 'pipe', 'pipe'] });
  logger.stdout.on('data', (buf) => lines.push(...buf.toString().split(/\r?\n/).filter(Boolean)));
  logger.stderr.on('data', () => {});

  const t0 = Date.now();
  let amRaw = '';
  try { amRaw = adb('shell', 'am start -W -n', `${PKG}/.MainActivity`); } catch (error) { amRaw = String(error.stdout || error.message); }
  const amMs = Date.now() - t0;
  const am = parseAmStart(amRaw);

  const pid = await waitPid(10000);
  const pidMs = Date.now() - t0;
  let cdp = null;
  let attachMs = null;
  let injectResult = null;
  let collect = null;
  let metrics = null;
  if (pid) {
    try {
      adb('forward', '--remove', `tcp:${PORT}`);
    } catch {}
    adb('forward', `tcp:${PORT}`, `localabstract:webview_devtools_remote_${pid}`);
    try {
      cdp = await connect({ retries: 60, delay: 100 });
      attachMs = Date.now() - t0;
      injectResult = await cdp.evaluate(INJECT);
    } catch (error) {
      injectResult = 'attach-failed: ' + String(error.message || error);
    }
  }

  // 等到启动后 READY_WAIT_MS（含 attach 已用时间）
  const remain = READY_WAIT_MS - (Date.now() - t0);
  if (remain > 0) await sleep(remain);
  if (cdp) {
    try { collect = await cdp.evaluate(COLLECT); } catch (error) { collect = { error: String(error.message || error) }; }
    metrics = await perfMetrics(cdp);
    cdp.close();
  }
  try { logger.kill(); } catch {}

  const filtered = lines.filter((l) => LOG_RE.test(l));
  const problems = filtered.filter((l) => LEVEL_RE.test(l)).slice(0, 40);
  const gfx = gfxSummary();
  const record = {
    run, at: new Date().toISOString(),
    version: adb('shell', 'dumpsys package', PKG).match(/versionName=([\w.]+)/)?.[1] || null,
    amRaw: amRaw.replace(/\r/g, '').split('\n').filter((l) => /Status|Activity|TotalTime|WaitTime|ThisTime|LaunchState/.test(l)),
    am, amMs, pid, pidMs, attachMs, injectResult,
    collect, metrics,
    gfx,
    logcat: { totalLines: lines.length, matched: filtered.length, problems, sample: filtered.slice(0, 30) },
  };
  writeFileSync(`coldstart-run${run}.json`, JSON.stringify(record, null, 2));
  const lt = collect?.longtask || {};
  log(`am: total=${am.totalTime} wait=${am.waitTime} this=${am.thisTime} cmd=${amMs}ms pid=${pidMs}ms attach=${attachMs}ms`);
  log(`nav: dcl=${collect?.nav?.domContentLoaded} load=${collect?.nav?.loadEventEnd} domInteractive=${collect?.nav?.domInteractive}`);
  log(`longtask: count=${lt.count} total=${lt.totalMs}ms top=${JSON.stringify((lt.top || []).map((x) => x.dur))}`);
  log(`gfx: frames=${gfx.totalFrames} janky=${gfx.janky}(${gfx.jankyPct}%) p99=${gfx.p99}`);
  log(`logcat problems=${problems.length}`);
  return record;
}

const records = [];
for (let i = 1; i <= RUNS; i += 1) {
  try {
    records.push(await runOnce(i));
  } catch (error) {
    records.push({ run: i, error: String(error.message || error) });
    log('run failed:', String(error.message || error));
  }
  await sleep(800);
}

writeFileSync('coldstart-summary.json', JSON.stringify(records, null, 2));
const totals = records.map((r) => r.am?.totalTime).filter((n) => typeof n === 'number');
const waits = records.map((r) => r.am?.waitTime).filter((n) => typeof n === 'number');
const ltCounts = records.map((r) => r.collect?.longtask?.count).filter((n) => typeof n === 'number');
const ltTotals = records.map((r) => r.collect?.longtask?.totalMs).filter((n) => typeof n === 'number');
log('\n=== SUMMARY ===');
log('TotalTime:', totals.join(', '), 'median=', median(totals));
log('WaitTime:', waits.join(', '), 'median=', median(waits));
log('longtasks:', ltCounts.join(', '), 'median=', median(ltCounts), '| totalMs:', ltTotals.join(', '), 'median=', median(ltTotals));
