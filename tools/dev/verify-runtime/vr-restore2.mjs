/* 现场恢复：clear 自定义配置、provider 回 deepseek、thinking 回 false，reload 后打印状态。 */
import { connect, sleep } from './vr-lib.mjs';

const cdp = await connect();
await cdp.evaluate(`(() => { try { window.CustomAndroid.clear(); } catch (e) {} })()`).catch(() => {});
await cdp.evaluate(`(() => {
  try { window.chatDisplayPrefs.save('provider', 'deepseek'); } catch (e) {}
  try { localStorage.setItem('chat-demo:provider', 'deepseek'); } catch (e) {}
  try { localStorage.setItem('chat-demo:thinking', 'false'); } catch (e) {}
  return true;
})()`);
await cdp.reload();
await sleep(900);
const state = await cdp.evaluate(`(() => ({
  providerPref: window.chatDisplayPrefs?.read?.('provider', '') ?? null,
  providerNative: window.DeepSeekAndroid?.getUiOption?.('provider') ?? null,
  providerLocal: localStorage.getItem('chat-demo:provider'),
  thinkingLocal: localStorage.getItem('chat-demo:thinking'),
  customConfig: (() => { try { return window.CustomAndroid?.getConfig?.() ?? null; } catch (e) { return 'ERR'; } })(),
  appVersion: document.querySelector('meta[name="application-version"]')?.content ?? null,
  mainScript: [...document.scripts].map((s) => s.src).find((src) => /main\\.[0-9a-f]+\\.js$/.test(src || '')) || null,
}))()`);
console.log(JSON.stringify(state, null, 2));
cdp.close();
process.exit(0);
