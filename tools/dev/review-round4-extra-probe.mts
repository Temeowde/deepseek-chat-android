// 第四轮补充：无空行 SSE 在 JS 侧的用户可见结果、连喷错误时的 sanitize、DONE 变体导致 complete=false。
/* eslint-disable */
// @ts-nocheck
const win: any = {
  chatDisplayPrefs: { read: (_k: string, f: string) => f, save: () => true },
  addEventListener: () => {}, removeEventListener: () => {},
  setTimeout: (fn: any, ms?: number) => setTimeout(fn, (ms ?? 0) >= 1000 ? 30 : (ms ?? 0)),
  clearTimeout: (id: any) => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
}
;(globalThis as any).window = win
;(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
;(globalThis as any).__API_ORIGIN__ = 'https://api.deepseek.com'
let scripts: any[][] = []; let calls: any[] = []
win.CustomAndroid = {
  getConfig: () => JSON.stringify({ name: 'p', baseUrl: 'https://api.x.com/v1', model: 'm', hasKey: true, keyLength: 8 }),
  chat: (id: string, body: string) => {
    const i = calls.length; calls.push(JSON.parse(body))
    ;(scripts[i] ?? []).forEach((ev: any, k: number) => setTimeout(() => win.__customBridgeDeliver?.(id, JSON.stringify(ev)), k + 1))
  },
  cancel: () => {},
}
const { streamCustom } = await import('../../web/src/services/custom/stream.js')
const { applyEvent, settleReply, canContinueReply } = await import('../../web/src/services/chat/reply.js')
const { describeReply } = await import('../../web/src/services/chat/describe.js')
const chunk = (s: string) => ({ type: 'chunk', data: s })
const seed = () => ({ id: 'r', role: 'assistant', createdAt: 0, status: 'streaming', blocks: [], model: 'm', provider: 'custom', thinking: false, search: false, prefix: true })
const run = async (label: string, request: any, list: any[][]) => {
  calls = []; scripts = list
  const events: any[] = []; let error: any = null
  try { for await (const e of streamCustom(request, new AbortController().signal)) events.push(e) } catch (e) { error = e }
  let reply: any = seed(); const idx = new Map<number, number>()
  for (const e of events) reply = applyEvent(reply, e, Date.now(), idx)
  reply = settleReply(reply, error ? 'error' : 'done', Date.now(), error ? { kind: error.kind, message: error.message, status: error.status } : undefined)
  console.log(`\n### ${label}\n  err=${error ? JSON.stringify(error.message) : '无'} blocks=${JSON.stringify(reply.blocks.map((b: any) => b.type))} status=${reply.status} stopReason=${reply.stopReason} canContinue=${canContinueReply(reply)}`)
  console.log(`  describe=${JSON.stringify(describeReply(reply))}`)
}
const req = () => ({ model: 'm', system: 's', messages: [{ role: 'user', content: 'hi' }], thinking: false })

// 1) 无空行 SSE：原生拼成一条非法 JSON + complete=true（复刻 ParseSim 场景 2 的结果）
await run('1 无空行 SSE → 原生 1 条拼接 JSON，complete=true', req(), [
  [chunk('{"choices":[{"delta":{"content":"A"}}]}{"choices":[{"delta":{"content":"B"}}]}{"choices":[{"delta":{},"finish_reason":"stop"}]}'),
   { type: 'done', status: 200, complete: true }],
])
// 2) 同一情况 complete=false（若拼接串里没有 finish_reason）
await run('2 无空行 SSE 且无 finish → complete=false', req(), [
  [chunk('{"choices":[{"delta":{"content":"A"}}]}{"choices":[{"delta":{"content":"B"}}]}'),
   { type: 'done', status: 200, complete: false }],
])
// 3) 两次都 HTML 500 → 最终展示是否剥标签
await run('3 二次 HTML 500 → 最终消息', req(), [
  [{ type: 'error', status: 500, message: '<html><head><title>500 Internal Server Error</title></head><body>nginx</body></html>' }],
  [{ type: 'error', status: 500, message: '<html><body>Bad Gateway</body></html>' }],
])
// 4) 413 HTML
await run('4 HTML 413', req(), [[{ type: 'error', status: 413, message: '<html><head><title>413 Too Large</title></head></html>' }], [{ type: 'done' }]])
// 5) 正常 finish + done.complete=false（原生误判场景）
await run('5 finish 已收到但 complete=false', req(), [
  [chunk(JSON.stringify({ choices: [{ delta: { content: '完整答案' } }] })), chunk(JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })), { type: 'done', status: 200, complete: false }],
])
