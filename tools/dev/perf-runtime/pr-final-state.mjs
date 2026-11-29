/* 最终现场核对：版本、数据条数、设置原值、无 VR-PERF 残留。只读。 */
import { adb, appPid, forwardToApp, connect, PKG } from './pr-lib.mjs';
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();
const out = await cdp.evaluate(`(async () => {
  const openDb = (name) => new Promise((res, rej) => { const r = indexedDB.open(name); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const db = await openDb('chat-demo');
  const all = (s) => new Promise((res, rej) => { const tx = db.transaction(s, 'readonly'); const r = tx.objectStore(s).getAll(); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const sessions = await all('sessions');
  const summaries = await all('sessionSummaries');
  db.close();
  const today = Date.now() - 3 * 3600 * 1000;
  return {
    providerDisplay: window.chatDisplayPrefs.read('provider', '(none)'),
    providerLS: localStorage.getItem('chat-demo:provider'),
    localBackup: localStorage.getItem('chat-demo:local-backup'),
    customConfig: (() => { try { return window.CustomAndroid.getConfig(); } catch (e) { return String(e); } })(),
    hasToken: window.__official && window.__official.hasToken ? window.__official.hasToken() : null,
    sessions: sessions.length,
    summaries: summaries.length,
    vrPerfSessions: sessions.filter(s => /VR-PERF/.test(s.title || '') || /VR-PERF/.test(JSON.stringify(s.messages || []).slice(0, 2000))).map(s => ({ id: s.id, title: s.title })),
    restoredSessionPresent: sessions.some(s => s.id === 'off_853bad2c-2e4e-489a-a939-b13de7d1a1e5'),
    recentMockSessions: sessions.filter(s => JSON.stringify(s.messages || []).includes('VR50-A') || JSON.stringify(s.messages || []).includes('MOCK-')).map(s => s.id),
    chatText: (document.querySelector('[data-chat-scroll]')?.innerText || document.body.innerText || '').slice(0, 80),
  };
})()`);
out.version = adb('shell', 'dumpsys package', PKG).match(/versionName=([\w.]+)/)?.[1];
out.webview = (adb('shell', 'dumpsys webviewupdate').match(/Current WebView package \(name, version\): \(([^)]+)\)/) || [])[1] || null;
out.gfx = (() => { const t = adb('shell', 'dumpsys gfxinfo', PKG); const p = (re) => (re.exec(t) || [])[1]; return { totalFrames: p(/Total frames rendered:\s*(\d+)/), janky: p(/Janky frames:\s*(\d+)/), jankyPct: p(/Janky frames:\s*\d+\s*\(([\d.]+)%\)/), p99: p(/99th percentile:\s*(\d+ms)/) }; })();
console.log(JSON.stringify(out, null, 2));
cdp.close();
