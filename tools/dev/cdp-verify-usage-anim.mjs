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

// 打开第一条历史会话
console.log(
  'open session =>',
  await evaluate(`(() => {
    const rows = [...document.querySelectorAll('[aria-label]')].filter((el) => el.offsetParent && /会话|chat/i.test(el.getAttribute('aria-label')));
    if (rows.length) { rows[0].click(); return 'clicked ' + rows.length }
    return 'no rows';
  })()`)
)
await sleep(2500)

// 找「额度」按钮并点击
console.log(
  'click usage =>',
  await evaluate(`(() => {
    const btn = [...document.querySelectorAll('button')].find((el) => el.offsetParent && /额度|用量|Usage/.test(el.textContent.trim() + (el.getAttribute('aria-label') || '')));
    if (!btn) return 'missing: ' + document.body.innerText.slice(-200).replace(/\\n/g, '|');
    btn.click();
    return 'clicked';
  })()`)
)
await sleep(60)
console.log('sheet present =>', await evaluate(`!!document.querySelector('[role=dialog]')`))
console.log(
  'sheet animation =>',
  await evaluate(`(() => {
    const dialog = document.querySelector('[role=dialog]');
    if (!dialog) return 'none';
    const cs = getComputedStyle(dialog);
    return cs.animationName + ' ' + cs.animationDuration;
  })()`)
)
shot('v32-usage-sheet')

// 关闭
await evaluate(`(() => { const o = document.querySelector('[role=presentation]'); if (o) o.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); return 'closed'; })()`)
socket.close()
