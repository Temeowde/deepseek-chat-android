/* 设置 localStorage 开关并验证（用于开关对照），带原值记录。用法：node pr-set-flag.mjs <key> <value> */
import { appPid, forwardToApp, connect } from './pr-lib.mjs';
const key = process.argv[2];
const value = process.argv[3];
if (!key) { console.log('usage: node pr-set-flag.mjs <key> <value>'); process.exit(1); }
if (!appPid()) { console.log('App 未运行'); process.exit(0); }
forwardToApp();
const cdp = await connect();
const out = await cdp.evaluate(`(() => {
  const before = localStorage.getItem(${JSON.stringify(key)});
  localStorage.setItem(${JSON.stringify(key)}, ${JSON.stringify(value)});
  return { key: ${JSON.stringify(key)}, before, after: localStorage.getItem(${JSON.stringify(key)}) };
})()`);
console.log(JSON.stringify(out));
cdp.close();
