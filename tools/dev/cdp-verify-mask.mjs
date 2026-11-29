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

// 直接用原生保存一份 24 位的测试配置，然后重载让 UI 显示已保存态
await evaluate(
  `(() => {
    window.CustomAndroid.saveConfig(JSON.stringify({
      name: '自定义',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-verify-mask-1234567890'
    }));
    return String(window.CustomAndroid.getConfig());
  })()`
).then((value) => console.log('seeded config =>', value))
await evaluate(`location.reload()`)
await sleep(9000)

// 设置 → 数据管理 → 自定义 API（provider 已是自定义）
await evaluate(
  `(() => { const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && /设置|Settings/.test(el.getAttribute('aria-label') || '')); if (b) b.click(); })()`
)
await sleep(1300)
await evaluate(`(() => {
  const rows = [...document.querySelectorAll('[aria-label]')].filter((el) => el.offsetParent && /数据管理|Data management/.test(el.getAttribute('aria-label')));
  if (rows.length) rows[rows.length - 1].click();
})()`)
await sleep(1300)
await evaluate(
  `(() => { const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim().startsWith('自定义 API')); if (b) b.click(); })()`
)
await sleep(1600)
console.log('mask text =>', await evaluate(`document.querySelector('[class*=apiKeyMask]')?.textContent`))
shot('v31-mask-custom')

// 清理
await evaluate(`(() => { window.CustomAndroid.clear(); return 'cleared'; })()`)
await evaluate(`location.reload()`)
await sleep(4000)
console.log('final config =>', await evaluate(`String(window.CustomAndroid.getConfig())`))
socket.close()
