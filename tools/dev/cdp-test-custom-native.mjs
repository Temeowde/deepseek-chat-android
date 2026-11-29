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
    const timer = setTimeout(() => resolve('TIMEOUT'), 8000)
    pending.set(id, (message) => {
      clearTimeout(timer)
      resolve(message.result?.result?.value)
    })
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }))
  })

// 1) 直接测原生：保存带 key 的配置，再读 hasKey
console.log(
  'native save =>',
  await evaluate(`window.CustomAndroid.saveConfig(JSON.stringify({name:'T',baseUrl:'https://api.deepseek.com/v1',model:'deepseek-chat',apiKey:'sk-direct-123456'}))`)
)
console.log('native config =>', await evaluate(`window.CustomAndroid.getConfig()`))

// 2) 再测「空 key 保存」是否会清掉
console.log(
  'empty key save =>',
  await evaluate(`window.CustomAndroid.saveConfig(JSON.stringify({name:'T',baseUrl:'https://api.deepseek.com/v1',model:'deepseek-chat',apiKey:''}))`)
)
console.log('after empty save =>', await evaluate(`window.CustomAndroid.getConfig()`))

// 3) 清理
console.log('clear =>', await evaluate(`(() => { window.CustomAndroid.clear(); return window.CustomAndroid.getConfig(); })()`))
socket.close()
