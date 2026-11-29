/* 4.6.30 现场探测：版本、provider、apiKey 是否存在（不输出 Key 本身）、thinking、自定义配置、会话数。 */
import { connect, sleep } from './vr-lib.mjs';

const cdp = await connect({ retries: 20, delay: 400 });
const state = await cdp.evaluate(`(() => ({
  appVersion: document.querySelector('meta[name="application-version"]')?.content ?? null,
  mainScript: [...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null,
  providerPref: (() => { try { return window.chatDisplayPrefs?.read?.('provider', ''); } catch (e) { return 'ERR'; } })(),
  providerNative: (() => { try { return window.DeepSeekAndroid?.getUiOption?.('provider') ?? ''; } catch (e) { return 'ERR'; } })(),
  apiKeyLength: (() => { try { const k = window.DeepSeekAndroid?.getApiKey?.(); return k ? String(k).length : 0; } catch (e) { return 'ERR:' + e.message; } })(),
  thinking: (() => { try { return localStorage.getItem('chat-demo:thinking'); } catch (e) { return 'ERR'; } })(),
  customConfig: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
  bodyTail: document.body.innerText.slice(-200),
}))()`);
console.log(JSON.stringify(state, null, 2));
cdp.close();
process.exit(0);
