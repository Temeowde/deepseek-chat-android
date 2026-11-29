/* 调试 c3：确认为什么 [DONE] 会出现在 textOf 里。 */
import { connect, sleep } from './vr-lib.mjs';
import { execFileSync } from 'node:child_process';

const ADB = 'D:\\AndroidToolchain\\sdk\\platform-tools\\adb.exe';
const SERIAL = 'WWI7YPJBFQEE7DHY';
const MOCK = 'http://127.0.0.1:11434';
const adb = (...args) => execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8' });
const pid = adb('shell', 'pidof', 'com.temeowde.dschat').trim();
try { adb('forward', '--remove', 'tcp:10200'); } catch {}
adb('forward', 'tcp:10200', `localabstract:webview_devtools_remote_${pid}`);
try { if (!adb('reverse', '--list').includes('tcp:11434')) adb('reverse', 'tcp:11434', 'tcp:11434'); } catch {}
const cdp = await connect();

await fetch(`${MOCK}/_reset`, { method: 'POST' });
await cdp.reload();
await cdp.waitFor(`!!document.querySelector('textarea')`, { timeout: 20000 });
await sleep(400);
await cdp.evaluate(`window.CustomAndroid.saveConfig(JSON.stringify({name:'mock',baseUrl:'${MOCK}/c3',model:'mock-model',apiKey:''}))`);
await cdp.evaluate(`(() => { window.chatDisplayPrefs.save('provider','custom'); localStorage.setItem('chat-demo:provider','custom'); return true; })()`);
await cdp.reload();
await cdp.waitFor(`!!document.querySelector('textarea')`, { timeout: 20000 });
await sleep(400);
await cdp.evaluate(`(() => {
  const ta = document.querySelector('textarea');
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(ta, 'VR-DEBUG-c3 tab DONE');
  ta.dispatchEvent(new Event('input', { bubbles: true }));
  return ta.value;
})()`);
await sleep(300);
await cdp.evaluate(`(() => {
  const visible = [...document.querySelectorAll('button')].filter((b) => b.offsetParent);
  visible.find((b) => b.getAttribute('aria-label') === '发送').click();
  return true;
})()`);
await sleep(3000);
const state = await cdp.evaluate(`(() => {
  const rows = [...document.querySelectorAll('[data-chat-role="assistant"]')];
  const last = rows[rows.length - 1] || null;
  const notice = last ? last.querySelector('[class*="notice"]') : null;
  const main = last ? last.querySelector('.ds-assistant-message-main-content') : null;
  const btns = last ? [...last.querySelectorAll('button')].map((b) => ({ label: b.getAttribute('aria-label'), text: (b.textContent || '').trim(), visible: !!b.offsetParent })) : [];
  return {
    lastAssistantText: last ? (last.innerText || '') : null,
    mainText: main ? (main.innerText || '') : null,
    noticeText: notice ? notice.innerText : null,
    buttons: btns,
    bodyTail: document.body.innerText.slice(-700),
    bodyHasDone: document.body.innerText.includes('[DONE]'),
  };
})()`);
console.log(JSON.stringify(state, null, 2));
const stats = await (await fetch(`${MOCK}/_stats`)).json();
console.log('MOCK', JSON.stringify(stats));
// 复原
await cdp.evaluate(`(() => { window.CustomAndroid.clear(); window.chatDisplayPrefs.save('provider','deepseek'); localStorage.setItem('chat-demo:provider','deepseek'); return true; })()`);
await cdp.reload();
await sleep(600);
cdp.close();
process.exit(0);
