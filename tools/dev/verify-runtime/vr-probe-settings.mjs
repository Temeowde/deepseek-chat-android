/* 探测设置页 DOM（4.5.17）：设置 → 数据管理 → 自定义 API → 供应商「自定义」，用于 case6 导航。 */
import { connect, sleep } from './vr-lib.mjs';
import { execFileSync } from 'node:child_process';

const ADB = 'D:\\AndroidToolchain\\sdk\\platform-tools\\adb.exe';
const SERIAL = 'WWI7YPJBFQEE7DHY';
const adb = (...args) => execFileSync(ADB, ['-s', SERIAL, ...args], { encoding: 'utf8' });
const pid = adb('shell', 'pidof', 'com.temeowde.dschat').trim();
try { adb('forward', '--remove', 'tcp:10200'); } catch {}
adb('forward', 'tcp:10200', `localabstract:webview_devtools_remote_${pid}`);
const cdp = await connect();

const dump = async (label) => {
  const info = await cdp.evaluate(`(() => {
    const buttons = [...document.querySelectorAll('button')]
      .filter((b) => b.offsetParent)
      .map((b) => ({ aria: b.getAttribute('aria-label'), text: (b.textContent || '').trim().slice(0, 40) }))
      .slice(0, 80);
    return {
      bodyText: document.body.innerText.slice(0, 1500),
      buttons,
      inputs: [...document.querySelectorAll('input')].filter((i) => i.offsetParent).map((i) => ({ type: i.type, placeholder: i.placeholder, value: i.value })),
    };
  })()`);
  console.log(`\n===== ${label} =====`);
  console.log(JSON.stringify(info, null, 2));
  return info;
};

const clickByText = (text) =>
  cdp.evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => b.offsetParent && (b.textContent || '').trim() === ${JSON.stringify(text)});
    if (btn) { btn.click(); return 'clicked'; }
    const btn2 = [...document.querySelectorAll('button')].find((b) => b.offsetParent && (b.textContent || '').includes(${JSON.stringify(text)}));
    if (btn2) { btn2.click(); return 'clicked-contains'; }
    return 'not-found';
  })()`);

await cdp.reload();
await cdp.waitFor(`!!document.querySelector('textarea')`, { timeout: 20000 });
await sleep(500);
// 打开设置
console.log('open settings =>', await cdp.evaluate(`(() => {
  const btns = [...document.querySelectorAll('button')].filter((b) => b.offsetParent && b.getAttribute('aria-label') === '设置');
  if (!btns.length) return 'no settings button';
  btns[btns.length - 1].click();
  return 'clicked ' + btns.length;
})()`));
await sleep(1200);
await dump('after open settings');
console.log('click 数据管理 =>', await clickByText('数据管理'));
await sleep(1000);
await dump('after 数据管理');
console.log('click 自定义 API =>', await clickByText('自定义 API'));
await sleep(1000);
await dump('after 自定义 API');
console.log('click 自定义 =>', await clickByText('自定义'));
await sleep(1000);
await dump('after 自定义（provider 选择）');

cdp.close();
process.exit(0);
