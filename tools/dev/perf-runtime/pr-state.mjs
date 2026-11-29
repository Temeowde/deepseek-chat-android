/* 现场状态只读快照：页面、可见文字、store 会话数量、设置开关原值。 */
import { adb, appPid, forwardToApp, connect, sleep } from './pr-lib.mjs';

const pid = appPid();
console.log('pid=', pid);
if (!pid) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
await sleep(300);

const cdp = await connect();
const info = await cdp.evaluate(`(() => {
  const out = {};
  out.href = location.href.slice(0, 200);
  out.title = document.title;
  out.readyState = document.readyState;
  out.hasTextarea = !!document.querySelector('textarea');
  out.globals = Object.keys(window).filter(k => /^(use|chat|store|__)/i.test(k)).slice(0, 80);
  out.visibleText = (document.body.innerText || '').slice(0, 1500);
  try {
    out.localKeys = Object.keys(localStorage);
    out.sessionKeys = Object.keys(sessionStorage);
  } catch (e) { out.storageErr = String(e); }
  return out;
})()`);
console.log(JSON.stringify(info, null, 2));

// 尝试读 store 里的会话列表（不写入）
const storeInfo = await cdp.evaluate(`(async () => {
  const out = { attempts: [] };
  const tryPath = async (label, fn) => {
    try {
      const v = await fn();
      out.attempts.push({ label, ok: true, value: v });
    } catch (e) { out.attempts.push({ label, ok: false, err: String(e).slice(0, 200) }); }
  };
  // zustand store 常见挂在 window.__store 或模块内；先找带有 conversations 的对象
  const seen = [];
  const walk = (obj, path, depth) => {
    if (!obj || depth > 2) return;
    try {
      for (const k of Object.keys(obj)) {
        if (k === 'conversations' || k === 'sessions' || k === 'chats') seen.push(path + '.' + k);
      }
    } catch {}
  };
  for (const k of Object.keys(window)) {
    if (/store/i.test(k)) walk(window[k], 'window.' + k, 0);
  }
  out.storeCandidates = seen.slice(0, 40);
  return out;
})()`);
console.log('STORE:', JSON.stringify(storeInfo, null, 2));

cdp.close();
