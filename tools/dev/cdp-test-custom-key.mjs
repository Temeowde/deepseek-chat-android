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
    const timer = setTimeout(() => resolve(null), 20000)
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

// 进 设置 → 数据管理 → 自定义 API → 切自定义供应商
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
  if (row) row.click();
})()`)
await sleep(700)
await evaluate(`(() => {
  const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === '自定义');
  if (b) b.click();
})()`)
await sleep(1500)

console.log('config before =>', await evaluate(`window.CustomAndroid?.getConfig?.()`))
shot('v25-custom-before')

// 用 React 的方式给三个输入框赋值
console.log(
  'fill =>',
  await evaluate(`(() => {
    const setValue = (input, value) => {
      const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const inputs = [...document.querySelectorAll('input')].filter((el) => el.offsetParent);
    const labels = [...document.querySelectorAll('label,div')].filter((el) => el.offsetParent);
    // 按顺序：Base URL、API Key、模型
    const visible = inputs.filter((el) => el.type !== 'checkbox');
    if (visible.length < 3) return 'inputs=' + visible.length;
    setValue(visible[0], 'https://api.openai.com/v1');
    setValue(visible[1], 'sk-test-key-123456');
    setValue(visible[2], 'gpt-4o-mini');
    return 'filled ' + visible.length;
  })()`)
)
await sleep(900)
shot('v25-custom-filled')

// 保存
console.log(
  'save =>',
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === '保存');
    if (!b) return 'missing';
    b.click();
    return 'clicked';
  })()`)
)
await sleep(1500)
console.log('config after save =>', await evaluate(`window.CustomAndroid?.getConfig?.()`))
console.log(
  'key row masked? =>',
  await evaluate(`document.body.innerText.includes('已保存') || !!document.querySelector('[class*=apiKeyMask]')`)
)
console.log('body tail =>', await evaluate(`document.body.innerText.replace(/\\n{2,}/g,'\\n').slice(-320)`))
shot('v25-custom-after-save')

// 清理测试配置
console.log('cleanup =>', await evaluate(`(() => { window.CustomAndroid?.clear?.(); return window.CustomAndroid?.getConfig?.(); })()`))
socket.close()
