const port = process.env.CDP_PORT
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

// 当前状态：上一轮已保存成功（key 已存）
console.log('config start =>', await evaluate(`String(window.CustomAndroid.getConfig())`))
console.log('masked start =>', await evaluate(`!!document.querySelector('[class*=apiKeyMask]')`))

// 1) 点「获取模型列表」
console.log(
  'click 获取模型列表 =>',
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && /获取模型列表/.test(el.textContent.trim()));
    if (!b) return 'missing';
    b.click();
    return 'clicked';
  })()`)
)

// 2) 轮询状态
for (let i = 0; i < 20; i += 1) {
  await sleep(1500)
  const text = await evaluate(`(() => {
    const box = document.querySelector('[class*=customActions]')?.parentElement;
    const tail = box ? box.innerText : document.body.innerText.slice(-400);
    return tail.replace(/\\n{2,}/g, '\\n').slice(-160);
  })()`)
  const masked = await evaluate(`!!document.querySelector('[class*=apiKeyMask]')`)
  console.log(`t=${(i + 1) * 1.5}s masked=${masked}`, JSON.stringify(text))
  if (String(text).includes('HTTP') || String(text).includes('连接失败') || String(text).includes('已获取') || String(text).includes('模型')) break
}

console.log('config after list =>', await evaluate(`String(window.CustomAndroid.getConfig())`))

// 3) 保存
console.log(
  'click 保存 =>',
  await evaluate(`(() => {
    const b = [...document.querySelectorAll('button')].find((el) => el.offsetParent && el.textContent.trim() === '保存');
    if (!b) return 'missing';
    b.click();
    return 'clicked';
  })()`)
)
await sleep(1500)
console.log('config after save =>', await evaluate(`String(window.CustomAndroid.getConfig())`))
console.log('masked after save =>', await evaluate(`!!document.querySelector('[class*=apiKeyMask]')`))
console.log('tail =>', await evaluate(`document.body.innerText.replace(/\\n{2,}/g,'\\n').slice(-180)`))
socket.close()
