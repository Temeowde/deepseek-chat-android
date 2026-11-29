// 补充：思考块是否仍会在重试后重复（produced 只数 text_delta）
/* eslint-disable */
// @ts-nocheck
const win: any = {
  chatDisplayPrefs: { read: (_k: string, f: string) => f, save: () => true },
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: (fn: any, ms?: number) => setTimeout(fn, Math.min(ms ?? 0, ms && ms > 200 ? 20 : (ms ?? 0))),
  clearTimeout: (id: any) => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
}
;(globalThis as any).window = win
;(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
;(globalThis as any).__API_ORIGIN__ = 'https://api.deepseek.com'
let scripts: any[][] = []
let calls: any[] = []
win.CustomAndroid = {
  getConfig: () => JSON.stringify({ name: 'p', baseUrl: 'https://api.x.com/v1', model: 'm', hasKey: true, keyLength: 8 }),
  chat: (id: string, body: string) => {
    const index = calls.length
    calls.push(JSON.parse(body))
    ;(scripts[index] ?? []).forEach((event: any, offset: number) =>
      setTimeout(() => win.__customBridgeDeliver?.(id, JSON.stringify(event)), offset + 1)
    )
  },
  cancel: () => {},
}
const { streamCustom } = await import('../../web/src/services/custom/stream.js')
const { applyEvent, settleReply } = await import('../../web/src/services/chat/reply.js')
const { buildReplyView } = await import('../../web/src/services/chat/view.js')
const chunk = (p: any) => ({ type: 'chunk', data: JSON.stringify(p) })
calls = []
scripts = [
  [
    chunk({ choices: [{ delta: { reasoning_content: '第一轮思考' } }] }),
    { type: 'error', status: 0, message: '自定义 API 请求失败：Read timed out' },
  ],
  [
    chunk({ choices: [{ delta: { reasoning_content: '第二轮思考' } }] }),
    chunk({ choices: [{ delta: { content: '最终答案' } }] }),
    chunk({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
    { type: 'done', status: 200 },
  ],
]
const events: any[] = []
let error: any = null
try {
  for await (const e of streamCustom(
    { model: 'm', system: 's', messages: [{ role: 'user', content: 'hi' }], thinking: true },
    new AbortController().signal
  )) events.push(e)
} catch (e) {
  error = e
}
let reply: any = {
  id: 'r', role: 'assistant', createdAt: 0, status: 'streaming', blocks: [],
  model: 'm', provider: 'custom', thinking: true, search: false, prefix: true,
}
const indexes = new Map<number, number>()
for (const e of events) reply = applyEvent(reply, e, Date.now(), indexes)
reply = settleReply(reply, error ? 'error' : 'done', Date.now())
console.log(`chat 次数=${calls.length} 错误=${JSON.stringify(error?.message)}`)
console.log(`blocks=${JSON.stringify(reply.blocks.map((b: any) => ({ type: b.type, text: b.text ?? b.thinking })))}`)
const view = buildReplyView(reply, false)
console.log(`view.answer=${JSON.stringify(view.answer?.text)}`)
console.log(`view.steps=${JSON.stringify(view.steps.map((s: any) => s.type))}`)
