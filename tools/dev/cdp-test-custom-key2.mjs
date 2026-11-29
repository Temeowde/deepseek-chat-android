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

const fillField = (labelText, value) =>
  evaluate(`(() => {
    const labels = [...document.querySelectorAll('label')].filter((el) => el.offsetParent);
    const label = labels.find((el) => el.textContent.trim().startsWith(${JSON.stringify(labelText)}));
    if (!label) return 'no label';
    const input = label.querySelector('input');
    if (!input) return 'no input';
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
    return 'ok';
  })()`)

const clickText = (text) =>
  evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === ${JSON.stringify(text)});
    if (!b) return 'missing';
    b.click();
    return 'ok';
  })()`)

const config = () => evaluate(`window.CustomAndroid?.getConfig?.()`)

// 进 设置 → 数据管理 → 自定义 API → 自定义供应商（这个测试设备当前 provider 已是自定义）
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

// 确保在自定义供应商（切换）
await evaluate(`(() => {
  const row = [...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim().startsWith('API 供应商'));
  if (row && !row.textContent.includes('自定义')) row.click();
})()`)
await sleep(700)
await evaluate(`(() => {
  const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === '自定义');
  if (b) b.click();
})()`)
await sleep(1400)

console.log('before:', await config())
console.log('fill url:', await fillField('Base URL', 'https://api.deepseek.com/v1'))
console.log('fill key:', await fillField('API Key', 'sk-test-1234567890'))
console.log('fill model:', await fillField('模型', 'deepseek-chat'))
await sleep(600)
shot('v26-1-filled')

console.log('get models:', await clickText('获取模型列表'))
await sleep(6000)
console.log('after get models:', await config())
console.log('body hint:', await evaluate(`document.body.innerText.includes('获取模型列表')`))

console.log('save:', await clickText('保存'))
await sleep(1500)
console.log('after save config:', await config())
console.log(
  'masked key visible?',
  await evaluate(`!!document.querySelector('[class*=apiKeyMask]')`)
)
console.log('status text:', await evaluate(`document.body.innerText.match(/已保存|保存失败|请填写|更换 Base URL[^\\n]*/g)?.slice(0,3)`))
shot('v26-2-after-save')

// 清理
console.log('cleanup:', await evaluate(`(() => { window.CustomAndroid?.clear?.(); return window.CustomAndroid?.getConfig?.(); })()`))
socket.close()
