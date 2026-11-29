/* 恢复现场：provider 回 deepseek、thinking 回 false，并 reload。 */
import { connect, sleep } from './vr-lib.mjs';

const provider = process.env.RESTORE_PROVIDER || 'deepseek';
const thinking = process.env.RESTORE_THINKING || 'false';
const cdp = await connect();
await cdp.evaluate(`(() => {
  try { window.chatDisplayPrefs.save('provider', ${JSON.stringify(provider)}); } catch (e) {}
  try { localStorage.setItem('chat-demo:provider', ${JSON.stringify(provider)}); } catch (e) {}
  try { localStorage.setItem('chat-demo:thinking', ${JSON.stringify(thinking)}); } catch (e) {}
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
  bodyTail: document.body.innerText.slice(-200),
}))()`);
console.log(JSON.stringify(state, null, 2));
cdp.close();
