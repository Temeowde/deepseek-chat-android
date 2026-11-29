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

// 1) 清空配置并重载页面，让 UI 回到「未配置」
await evaluate(`(() => { window.CustomAndroid.clear(); return 'cleared'; })()`)
await evaluate(`location.reload()`)
await sleep(9000)

// 2) 进 设置 → 数据管理 → 自定义 API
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
await sleep(1500)

// 3) 填三项
console.log(
  'fill =>',
  await evaluate(`(() => {
    const setValue = (input, value) => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, value);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const inputs = [...document.querySelectorAll('input')].filter((el) => el.offsetParent && el.type !== 'checkbox');
    const url = inputs.find((el) => /https:\\/\\//.test(el.placeholder));
    const key = inputs.find((el) => /sk-/.test(el.placeholder));
    const model = inputs.find((el) => /gpt-4o-mini|例如/.test(el.placeholder));
    if (!url || !key || !model) return 'missing: ' + inputs.map((el) => el.placeholder).join('|');
    setValue(url, 'https://api.deepseek.com/v1');
    setValue(key, 'sk-verify-452-1234567890');
    setValue(model, 'deepseek-chat');
    return 'ok';
  })()`)
)
await sleep(700)

// 4) 先点「获取模型列表」
console.log(
  ' 获取模型列表 =>',
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && /获取模型列表/.test(el.textContent.trim()));
    if (!b) return 'missing'; b.click(); return 'clicked';
  })()`)
)
await sleep(4500)
console.log('after list · config =>', await evaluate(`String(window.CustomAndroid.getConfig())`))
console.log('after list · password input value =>', await evaluate(`JSON.stringify((document.querySelector('input[type=password]') || {}).value || '')`))

// 5) 再点保存
console.log(
  ' 保存 =>',
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === '保存');
    if (!b) return 'missing'; b.click(); return 'clicked';
  })()`)
)
await sleep(1800)
console.log('after save · config =>', await evaluate(`String(window.CustomAndroid.getConfig())`))
console.log('after save · masked =>', await evaluate(`!!document.querySelector('[class*=apiKeyMask]')`))
console.log('after save · password input gone =>', await evaluate(`!document.querySelector('input[type=password]')`))
shot('v30-after-fix')

// 6) 收尾：清掉测试配置并重载，别再留下假 Key
await evaluate(`(() => { window.CustomAndroid.clear(); return 'cleaned'; })()`)
await evaluate(`location.reload()`)
await sleep(4000)
console.log('final config =>', await evaluate(`String(window.CustomAndroid.getConfig())`))
socket.close()
