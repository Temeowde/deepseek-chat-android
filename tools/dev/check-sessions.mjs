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
    const timer = setTimeout(() => resolve('TIMEOUT'), 20000)
    pending.set(id, (message) => {
      clearTimeout(timer)
      resolve(message.result?.result?.value)
    })
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }))
  })

console.log(
  'sessions =>',
  await evaluate(`(async () => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('chat-demo')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const names = [...db.objectStoreNames]
    const count = (name) => new Promise((resolve) => {
      const tx = db.transaction(name, 'readonly')
      const req = tx.objectStore(name).count()
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(-1)
    })
    const result = { version: db.version, stores: names }
    for (const name of names) {
      result[name] = await count(name)
    }
    db.close()
    return JSON.stringify(result)
  })()`)
)
socket.close()
