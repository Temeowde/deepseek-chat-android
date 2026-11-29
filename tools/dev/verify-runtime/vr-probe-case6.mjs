/* 探测 case6：本地 http 配置保存后，设置→数据管理→自定义 API 的显示。 */
import { connect, sleep } from './vr-lib.mjs';
import { execFileSync } from 'node:child_process';

const ADB = 'D:\\AndroidToolchain\\sdk\\platform-tools\\adb.exe';
const SERIAL = 'WWI7YPJBFQEE7DHY';
const adb = (...args) => execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8' });
const pid = adb('shell', 'pidof', 'com.temeowde.dschat').trim();
try { adb('forward', '--remove', 'tcp:10200'); } catch {}
adb('forward', 'tcp:10200', `localabstract:webview_devtools_remote_${pid}`);
const cdp = await connect();

const clickByText = (text) =>
  cdp.evaluate(`(() => {
    const exact = [...document.querySelectorAll('button')].find((b) => b.offsetParent && (b.textContent || '').trim() === ${JSON.stringify(text)});
    if (exact) { exact.click(); return 'clicked'; }
    const contains = [...document.querySelectorAll('button')].find((b) => b.offsetParent && (b.textContent || '').includes(${JSON.stringify(text)}));
    if (contains) { contains.click(); return 'clicked-contains'; }
    return 'not-found';
  })()`);

await cdp.reload();
await cdp.waitFor(`!!document.querySelector('textarea')`, { timeout: 20000 });
await sleep(400);
const save = await cdp.evaluate(`window.CustomAndroid.saveConfig(JSON.stringify({name:'mock',baseUrl:'http://127.0.0.1:11434/v1',model:'mock-model',apiKey:''}))`);
await cdp.evaluate(`(() => { window.chatDisplayPrefs.save('provider','custom'); localStorage.setItem('chat-demo:provider','custom'); return true; })()`);
await cdp.reload();
await cdp.waitFor(`!!document.querySelector('textarea')`, { timeout: 20000 });
await sleep(500);
console.log('saveConfig =>', save);
console.log('provider =>', await cdp.evaluate(`window.chatDisplayPrefs.read('provider','')`));
await cdp.evaluate(`(() => {
  const btns = [...document.querySelectorAll('button')].filter((b) => b.offsetParent && b.getAttribute('aria-label') === '设置');
  btns[btns.length - 1].click(); return true;
})()`);
await sleep(1000);
console.log('数据管理 =>', await clickByText('数据管理'));
await sleep(900);
console.log('自定义 API =>', await clickByText('自定义 API'));
await sleep(900);
const result = await cdp.evaluate(`(() => {
  const bodyText = document.body.innerText;
  const inputs = [...document.querySelectorAll('input')]
    .filter((i) => i.offsetParent)
    .map((i) => ({ type: i.type, placeholder: i.placeholder, value: i.value }));
  return {
    hasHint: bodyText.includes('本地/局域网服务一般不需要 API Key，可直接保存使用'),
    hasKeyMissingError: bodyText.includes('保存后没有读到 API Key'),
    bodySlice: bodyText.slice(0, 1200),
    inputs,
  };
})()`);
console.log(JSON.stringify(result, null, 2));
cdp.close();
process.exit(0);
