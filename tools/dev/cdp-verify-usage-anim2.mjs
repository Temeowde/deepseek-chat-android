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
    const timer = setTimeout(() => resolve('TIMEOUT'), 12000)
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
const clickByLabel = (label) =>
  evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && (el.getAttribute('aria-label') || '') === ${JSON.stringify(label)});
    if (!b) return 'missing';
    b.click();
    return 'clicked';
  })()`)

console.log('back to list =>', await clickByLabel('返回对话列表'))
await sleep(1200)

console.log(
  'sessions =>',
  await evaluate(`JSON.stringify([...document.querySelectorAll('[role=button], button')].filter((el) => el.offsetParent && el.textContent.trim().length > 3).slice(0, 12).map((el) => el.textContent.trim().slice(0, 24)))`)
)

console.log(
  'open first session =>',
  await evaluate(`(() => {
    const candidates = [...document.querySelectorAll('button, [role=button]')].filter((el) => el.offsetParent && !/设置|新对话|多选|边栏|自动朗读|语音|附件|搜索|思考/.test((el.getAttribute('aria-label') || '') + el.textContent));
    const target = candidates.find((el) => el.textContent.trim().length > 3);
    if (!target) return 'missing';
    target.click();
    return 'clicked: ' + target.textContent.trim().slice(0, 30);
  })()`)
)
await sleep(2500)
shot('v33-session')

console.log(
  'usage button =>',
  await evaluate(`(() => {
    const btns = [...document.querySelectorAll('button')].filter((el) => el.offsetParent);
    const btn = btns.find((el) => /额度|用量|消耗|Usage|cost/i.test((el.getAttribute('aria-label') || '') + el.textContent));
    if (!btn) return 'missing; labels=' + btns.map((el) => (el.getAttribute('aria-label') || '') + el.textContent.trim().slice(0, 10)).slice(0, 20).join(',');
    btn.click();
    return 'clicked';
  })()`)
)
await sleep(80)
console.log('dialog =>', await evaluate(`!!document.querySelector('[role=dialog]')`))
console.log(
  'animation =>',
  await evaluate(`(() => {
    const d = document.querySelector('[role=dialog]');
    if (!d) return 'none';
    const overlay = d.parentElement;
    const cs = getComputedStyle(d);
    const os = getComputedStyle(overlay);
    return 'sheet=' + cs.animationName + '/' + cs.animationDuration + ' overlay=' + os.animationName + '/' + os.animationDuration;
  })()`)
)
shot('v33-usage-sheet')
socket.close()
