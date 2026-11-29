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

// 按 placeholder 精确填三个输入框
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
    if (!url || !key || !model) return 'missing ' + JSON.stringify(inputs.map((el) => el.placeholder));
    setValue(url, 'https://api.deepseek.com/v1');
    setValue(key, 'sk-test-repro-1234567890');
    setValue(model, 'deepseek-chat');
    return 'ok';
  })()`)
)
await sleep(800)
console.log('values =>', await evaluate(`JSON.stringify([...document.querySelectorAll('input')].filter((el) => el.offsetParent && el.type !== 'checkbox').map((el) => el.value))`))

console.log('config before =>', await evaluate(`String(window.CustomAndroid.getConfig())`))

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
console.log('config after =>', await evaluate(`String(window.CustomAndroid.getConfig())`))
console.log('masked shown =>', await evaluate(`!!document.querySelector('[class*=apiKeyMask]')`))
console.log('page tail =>', await evaluate(`document.body.innerText.replace(/\\n{2,}/g,'\\n').slice(-200)`))
socket.close()
