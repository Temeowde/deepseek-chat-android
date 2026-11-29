/* 探针：聊天输入区 DOM + 自定义 API 桥/供应商/登录状态快照。 */
import { appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();

const snap = await cdp.evaluate(`(() => ({
  providerPref: window.chatDisplayPrefs ? window.chatDisplayPrefs.read('provider', '(none)') : null,
  lsProvider: localStorage.getItem('chat-demo:provider'),
  localBackup: localStorage.getItem('chat-demo:local-backup'),
  hasToken: window.__official && window.__official.hasToken ? window.__official.hasToken() : 'no-official',
  customAndroid: !!window.CustomAndroid,
  customKeys: window.CustomAndroid ? Object.keys(window.CustomAndroid) : null,
  customConfig: (() => { try { return window.CustomAndroid ? window.CustomAndroid.getConfig() : null; } catch (e) { return String(e); } })(),
  textareas: Array.from(document.querySelectorAll('textarea')).map(t => ({ cls: String(t.className).slice(0,40), placeholder: t.placeholder, rect: (()=>{const r=t.getBoundingClientRect();return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]})() })),
  composerButtons: Array.from(document.querySelectorAll('button')).filter(b => { const r = b.getBoundingClientRect(); return r.y > innerHeight * 0.65 && r.width > 0; }).map(b => ({ cls: String(b.className).slice(0,40), aria: b.getAttribute('aria-label'), text: (b.innerText||'').slice(0,20), rect: (()=>{const r=b.getBoundingClientRect();return [Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]})() })),
}))()`);
console.log(JSON.stringify(snap, null, 2));
cdp.close();
