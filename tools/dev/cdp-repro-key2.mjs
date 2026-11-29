import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'

const port = process.env.CDP_PORT
const adb = 'D:/AndroidToolchain/sdk/platform-tools/adb.exe'
const device = 'WWI7YPJBFQEE7DHY'
const OUT = 'C:/Users/zzzy/Desktop/1121/ds-merged/.build/'

const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json()
const target = list.find((item) => item.type === 'page')
const socket = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((resolve) => socket.addEventListener('open', resolve, { once: true }))

let sequence = 0
const pending = new Map()
socket.addEventListener('message', (event) => {
  const message = JSON.parse(event.data)
  const resolver = pending.get(message.id)
  if (resolver) {
    pending.delete(message.id)
    resolver(message)
  }
})
const evaluate = (expression) =>
  new Promise((resolve) => {
    const id = ++sequence
    const timer = setTimeout(() => resolve('TIMEOUT'), 10000)
    pending.set(id, (message) => {
      clearTimeout(timer)
      resolve(message.result?.result?.value)
    })
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }))
  })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const shot = (name) => {
  execFileSync(adb, ['-s', device, 'shell', 'screencap', '-p', `/sdcard/${name}.png`])
  const buffer = execFileSync(adb, ['-s', device, 'exec-out', 'cat', `/sdcard/${name}.png`], { maxBuffer: 20 << 20 })
  writeFileSync(OUT + name + '.png', buffer)
  console.log('shot', name)
}

// 先确保是「自定义」供应商，并清空旧配置
await evaluate(`(() => { window.CustomAndroid?.clear?.(); return 'cleared'; })()`)

// 设置 → 数据管理 → 自定义 API
await evaluate(
  `(() => { const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && /设置|Settings/.test(el.getAttribute('aria-label') || '')); if (b) b.click(); })()`
)
await sleep(1200)
await evaluate(`(() => {
  const rows = [...document.querySelectorAll('[aria-label]')].filter((el) => el.offsetParent && /数据管理|Data management/.test(el.getAttribute('aria-label')));
  if (rows.length) rows[rows.length - 1].click();
})()`)
await sleep(1300)
await evaluate(
  `(() => { const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim().startsWith('自定义 API')); if (b) b.click(); })()`
)
await sleep(1400)
await evaluate(`(() => {
  const row = [...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim().startsWith('API 供应商'));
  if (row && !row.textContent.includes('自定义')) row.click();
})()`)
await sleep(700)
await evaluate(`(() => {
  const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === '自定义');
  if (b) b.click();
})()`)
await sleep(1500)

// 按占位符/顺序填三个输入框（Base URL / API Key / 模型）
console.log(
  'fill =>',
  await evaluate(`(() => {
    const setValue = (input, value) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const inputs = [...document.querySelectorAll('input')].filter((el) => el.offsetParent && el.type !== 'checkbox');
    const url = inputs.find((el) => /https?:/.test(el.placeholder) || /https?:/.test(el.value));
    const key = inputs.find((el) => /sk-|Key/i.test(el.placeholder) || el.type === 'password');
    const model = inputs.find((el) => el !== url && el !== key);
    if (!url || !key || !model) return JSON.stringify({ count: inputs.length, url: !!url, key: !!key, model: !!model });
    setValue(url, 'https://api.deepseek.com/v1');
    setValue(key, 'sk-test-repro-1234567890');
    setValue(model, 'deepseek-chat');
    return 'ok';
  })()`)
)
await sleep(800)
shot('v27-1-filled')

console.log('config before save =>', await evaluate(`window.CustomAndroid?.getConfig?.()`))

// 保存
console.log(
  'click save =>',
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === '保存');
    if (!b) return 'missing';
    b.click();
    return 'clicked';
  })()`)
)
await sleep(1500)
console.log('config after save =>', await evaluate(`window.CustomAndroid?.getConfig?.()`))
console.log('masked =>', await evaluate(`!!document.querySelector('[class*=apiKeyMask]')`))
shot('v27-2-after-save')
socket.close()
