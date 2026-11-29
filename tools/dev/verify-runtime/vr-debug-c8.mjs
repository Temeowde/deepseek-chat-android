/* 调试 c8（多行 data）真实原生链路：包装真实 __customBridgeDeliver 记录事件，不改假桥逻辑。 */
import { connect, sleep, js } from './vr-lib.mjs';
import { execFileSync } from 'node:child_process';

const ADB = 'D:\\AndroidToolchain\\sdk\\platform-tools\\adb.exe';
const SERIAL = 'WWI7YPJBFQEE7DHY';
const MOCK = 'http://127.0.0.1:11434';
const adb = (...args) => execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8' });

const pid = adb('shell', 'pidof', 'com.temeowde.dschat').trim();
try { adb('forward', '--remove', 'tcp:10200'); } catch {}
adb('forward', 'tcp:10200', `localabstract:webview_devtools_remote_${pid}`);
try {
  if (!adb('reverse', '--list').includes('tcp:11434')) adb('reverse', 'tcp:11434', 'tcp:11434');
} catch {}

const cdp = await connect();
const reload = async () => {
  await cdp.reload();
  await cdp.waitFor(`!!document.querySelector('textarea') && !!window.chatDisplayPrefs`, { timeout: 20000 });
  await sleep(400);
};

await fetch(`${MOCK}/_reset`, { method: 'POST' });
await reload();
const save = await cdp.evaluate(`window.CustomAndroid.saveConfig(JSON.stringify({name:'mock',baseUrl:'${MOCK}/c8',model:'mock-model',apiKey:''}))`);
await cdp.evaluate(`(() => { window.chatDisplayPrefs.save('provider','custom'); localStorage.setItem('chat-demo:provider','custom'); return true; })()`);
await reload();
await cdp.evaluate(`(() => {
  const orig = window.__customBridgeDeliver;
  window.__dbgEvents = [];
  window.__customBridgeDeliver = (id, payload) => {
    try { window.__dbgEvents.push({ id, payload: String(payload).slice(0, 800) }); } catch (e) {}
    return orig(id, payload);
  };
  return true;
})()`);
await cdp.evaluate(`(() => {
  const ta = document.querySelector('textarea');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, 'VR-DEBUG-c8 多行 data');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return ta.value;
})()`);
await sleep(300);
await cdp.evaluate(`(() => {
  const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
  const send = visible.find((b) => b.getAttribute('aria-label') === '发送');
  send.click();
  return true;
})()`);
await sleep(3000);
const state = await cdp.evaluate(`(() => {
  const rows = [...document.querySelectorAll('[data-chat-role="assistant"]')];
  const last = rows[rows.length - 1];
  const notice = last ? last.querySelector('[class*="notice"]') : null;
  return {
    events: window.__dbgEvents,
    lastText: last ? (last.innerText || '').trim() : null,
    notice: notice ? notice.innerText : null,
    bodyTail: document.body.innerText.slice(-500),
  };
})()`);
console.log(JSON.stringify({ save, ...state }, null, 2));
const stats = await (await fetch(`${MOCK}/_stats`)).json();
console.log('MOCK', JSON.stringify(stats));
cdp.close();
process.exit(0);
