/* 只读状态探针：确认设备/页面/供应商/自定义配置/可用注入点。 */
import { connect, sleep } from './vr-lib.mjs';

const cdp = await connect();
await sleep(500);
const state = await cdp.evaluate(`(() => {
  const text = document.body.innerText || '';
  const meta = document.querySelector('meta[name="application-version"]');
  const prefs = window.chatDisplayPrefs;
  const readPref = (key, fallback) => { try { return prefs?.read?.(key, fallback); } catch (e) { return 'ERR:' + e.message; } };
  const localProvider = (() => { try { return localStorage.getItem('chat-demo:provider'); } catch (e) { return 'ERR'; } })();
  let nativeProvider = null;
  try { nativeProvider = window.DeepSeekAndroid?.getUiOption?.('provider') ?? null; } catch (e) { nativeProvider = 'ERR:' + e.message; }
  let customConfig = null;
  try { customConfig = window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { customConfig = 'ERR:' + e.message; }
  const customDescriptor = (() => {
    try { const d = Object.getOwnPropertyDescriptor(window, 'CustomAndroid'); return d ? { configurable: d.configurable, writable: d.writable, enumerable: d.enumerable, hasGet: typeof d.get === 'function' } : null; } catch (e) { return 'ERR:' + e.message; }
  })();
  const scripts = [...document.scripts].map((s) => s.src).filter(Boolean).slice(0, 30);
  const fileInputs = [...document.querySelectorAll('input[type=file]')].map((i) => ({ accept: i.accept, multiple: i.multiple, hidden: i.hidden }));
  return {
    href: location.href,
    title: document.title,
    appVersion: meta?.content ?? null,
    scriptCount: scripts.length,
    mainScripts: scripts.filter((src) => /main|index/.test(src)).slice(0, 6),
    providerRead: readPref('provider', ''),
    localProvider,
    nativeProvider,
    customConfig,
    customBridgeDeliver: typeof window.__customBridgeDeliver,
    deepseekAndroid: typeof window.DeepSeekAndroid,
    customAndroid: typeof window.CustomAndroid,
    customAndroidDescriptor: customDescriptor,
    textareaCount: document.querySelectorAll('textarea').length,
    textareaPlaceholder: document.querySelector('textarea')?.placeholder ?? null,
    fileInputs,
    bodyTail: text.slice(-1200),
    localKeys: Object.keys(localStorage).filter((key) => /provider|custom/i.test(key)),
  };
})()`);
console.log(JSON.stringify(state, null, 2));
cdp.close();
