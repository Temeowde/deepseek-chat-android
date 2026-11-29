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

const usageButton = () =>
  evaluate(`(() => {
    const btns = [...document.querySelectorAll('button')].filter((el) => el.offsetParent);
    const btn = btns.find((el) => /额度|用量|消耗|Usage|cost/i.test((el.getAttribute('aria-label') || '') + el.textContent));
    return btn ? ((btn.getAttribute('aria-label') || '') + '|' + btn.textContent.trim()).slice(0, 40) : 'none';
  })()`)

const openSession = (name) =>
  evaluate(`(() => {
    const items = [...document.querySelectorAll('button, [role=button], a, div')].filter((el) => el.offsetParent && el.textContent.trim().startsWith(${JSON.stringify(name)}) && el.textContent.trim().length < ${name.length + 40});
    const item = items[items.length - 1];
    if (!item) return 'missing';
    item.click();
    return 'clicked';
  })()`)

for (const name of ['MANUAL-COMPRESS 爆满测试', '问候回应', 'Demo与App差异']) {
  console.log('open', name, '=>', await openSession(name))
  await sleep(2200)
  const label = await usageButton()
  console.log('  usage button =>', label)
  if (label !== 'none') {
    console.log(
      '  click =>',
      await evaluate(`(() => {
        const btns = [...document.querySelectorAll('button')].filter((el) => el.offsetParent);
        const btn = btns.find((el) => /额度|用量|消耗|Usage|cost/i.test((el.getAttribute('aria-label') || '') + el.textContent));
        if (!btn) return 'missing';
        btn.click();
        return 'clicked';
      })()`)
    )
    await sleep(80)
    console.log('  dialog =>', await evaluate(`!!document.querySelector('[role=dialog]')`))
    console.log(
      '  animation =>',
      await evaluate(`(() => {
        const d = document.querySelector('[role=dialog]');
        if (!d) return 'none';
        const cs = getComputedStyle(d);
        const os = getComputedStyle(d.parentElement);
        return 'sheet=' + cs.animationName + '/' + cs.animationDuration + ' overlay=' + os.animationName + '/' + os.animationDuration;
      })()`)
    )
    shot('v34-usage-open')
    break
  }
  console.log(
    '  back =>',
    await evaluate(`(() => { const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && (el.getAttribute('aria-label') || '') === '返回对话列表'); if (b) { b.click(); return 'ok' } return 'missing'; })()`)
  )
  await sleep(1200)
}
socket.close()
