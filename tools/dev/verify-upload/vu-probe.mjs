/* 现场探针：版本、provider、Key 状态、设置存储、附件输入框、当前页面。 */
import { connect, ensureForward, sleep } from './vu-lib.mjs';

await ensureForward();
const cdp = await connect();
await sleep(400);
const state = await cdp.evaluate(`(() => {
  const prefs = window.chatDisplayPrefs;
  const readPref = (k, d) => { try { return prefs?.read?.(k, d); } catch (e) { return 'ERR:' + e.message; } };
  const ls = {};
  try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); ls[k] = localStorage.getItem(k); } } catch (e) {}
  const lsKeyEntries = Object.fromEntries(Object.entries(ls).map(([k, v]) => [k, /key|token|auth/i.test(k) ? (v ? '<' + String(v).length + ' chars>' : '<empty>') : v]));
  const bridgeNames = (() => { try { return Object.getOwnPropertyNames(window.DeepSeekAndroid || {}); } catch (e) { return ['ERR:' + e.message]; } })();
  const customNames = (() => { try { return Object.getOwnPropertyNames(window.CustomAndroid || {}); } catch (e) { return ['ERR:' + e.message]; } })();
  const globals = Object.keys(window).filter((k) => /setting|Setting|store|Store|upload|Upload|attach|Attach/i.test(k)).slice(0, 60);
  const inputs = [...document.querySelectorAll('input[type=file]')].map((i, idx) => ({
    idx, accept: i.accept, multiple: i.multiple, hidden: i.hidden,
    display: getComputedStyle(i).display, connected: i.isConnected,
    cls: i.className, parentCls: i.parentElement?.className,
  }));
  const meta = document.querySelector('meta[name="application-version"]');
  return {
    href: location.href,
    title: document.title,
    ua: navigator.userAgent,
    appVersion: meta?.content ?? null,
    mainScript: [...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null,
    dpr: devicePixelRatio,
    viewport: { w: innerWidth, h: innerHeight },
    providerPref: readPref('provider', ''),
    providerLocal: ls['chat-demo:provider'] ?? null,
    searchPref: readPref('search', null),
    nativeUi: (() => { try { return { provider: window.DeepSeekAndroid?.getUiOption?.('provider') ?? null }; } catch (e) { return 'ERR:' + e.message; } })(),
    customConfig: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR:' + e.message; } })(),
    bridgeNames,
    customNames,
    globals,
    localStorageKeys: Object.keys(ls),
    lsKeyEntries,
    inputs,
    textareaCount: document.querySelectorAll('textarea').length,
    bodyTail: (document.body.innerText || '').slice(-900),
    railCount: document.querySelectorAll('[class*=ds-attach-toggle]').length,
  };
})()`);
console.log(JSON.stringify(state, null, 2));
cdp.close();
