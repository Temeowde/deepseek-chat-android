// 第二轮补充探针：桥兜底是否取消原生、interrupted 对上下文的连锁影响、HTML 状态分类。
/* eslint-disable */
// @ts-nocheck

const win: any = {
  chatDisplayPrefs: { read: (_k: string, fallback: string) => fallback, save: () => true },
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: (fn: any, ms?: number) => setTimeout(fn, Math.min(ms ?? 0, ms && ms > 200 ? 30 : (ms ?? 0))),
  clearTimeout: (id: any) => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
}
;(globalThis as any).window = win
;(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
;(globalThis as any).__API_ORIGIN__ = 'https://api.deepseek.com'

let scripts: any[][] = []
let calls: any[] = []
let cancels: string[] = []
win.CustomAndroid = {
  getConfig: () => JSON.stringify({ name: 'p', baseUrl: 'https://api.x.com/v1', model: 'm', hasKey: true, keyLength: 8 }),
  chat: (id: string, body: string) => {
    const index = calls.length
    calls.push(JSON.parse(body))
    ;(scripts[index] ?? []).forEach((event: any, offset: number) =>
      setTimeout(() => win.__customBridgeDeliver?.(id, JSON.stringify(event)), offset + 1)
    )
  },
  cancel: (id: string) => cancels.push(id),
}

const { streamCustom } = await import('../../web/src/services/custom/stream.js')
const { applyEvent, settleReply, toRequestMessages, getContextRounds } = await import(
  '../../web/src/services/chat/reply.js'
)
const { describeReply } = await import('../../web/src/services/chat/describe.js')

const chunk = (payload: any) => ({ type: 'chunk', data: JSON.stringify(payload) })
const req = () => ({
  model: 'm', system: 's', messages: [{ role: 'user', content: 'hi' }], thinking: false,
})

// 1) 兜底定时器触发后有没有取消原生请求（计费是否继续）
{
  calls = []; cancels = []; scripts = [[]]
  const events: any[] = []
  try {
    for await (const event of streamCustom(req(), new AbortController().signal)) events.push(event)
  } catch {}
  console.log(`\n### Q1 5 分钟兜底/无事件收尾后：api.cancel 调用次数 = ${cancels.length}（0 表示原生还在跑）`)
}

// 2) interrupted 会让回复 status=error → 历史轮次被整轮丢弃（上下文断片）
{
  const user1: any = { id: 'u1', role: 'user', content: '第一轮问题', files: [], createdAt: 1 }
  const replyLike: any = {
    id: 'a1', role: 'assistant', createdAt: 2, status: 'error',
    blocks: [{ type: 'text', text: '完整但被标错的答案' }],
    model: 'm', provider: 'custom', thinking: false, search: false, prefix: true,
    error: { kind: 'interrupted', message: '供应商连接中途断开了' },
  }
  const user2: any = { id: 'u2', role: 'user', content: '第二轮问题', files: [], createdAt: 3 }
  const history = [user1, replyLike]
  const rounds = getContextRounds(history)
  const messages = toRequestMessages(history, user2)
  console.log(`\n### Q2 interrupted 回复进上下文的情况`)
  console.log(`  getContextRounds 轮数 = ${rounds.length}`)
  console.log(`  toRequestMessages = ${JSON.stringify(messages.map((m: any) => ({ role: m.role, content: typeof m.content === 'string' ? m.content : '[blocks]' })))}`)
}

// 3) HTML 401 / 403（Cloudflare 拦截页、登录页常见）会被翻译成什么
const runErr = async (label: string, status: number, body: string) => {
  calls = []; cancels = []; scripts = [[{ type: 'error', status, message: body }], [{ type: 'done' }]]
  let error: any = null
  try {
    for await (const _ of streamCustom(req(), new AbortController().signal)) {
    }
  } catch (e) {
    error = e
  }
  const reply: any = settleReply(
    { id: 'r', role: 'assistant', createdAt: 0, status: 'streaming', blocks: [], model: 'm', provider: 'custom', thinking: false, search: false, prefix: true },
    'error',
    Date.now(),
    { kind: error.kind, message: error.message, status: error.status }
  )
  console.log(`\n### ${label}`)
  console.log(`  chat 次数=${calls.length}  status=${error.status} msg=${JSON.stringify(error.message)}`)
  console.log(`  describeReply=${JSON.stringify(describeReply(reply))}`)
}
await runErr('Q3 HTML 401（登录/拦截页）', 401, '<html><body><h1>401 Unauthorized</h1></body></html>')
await runErr('Q4 HTML 403（Cloudflare 拦截）', 403, '<html><body>Access denied</body></html>')
await runErr('Q5 HTML 503（网关）', 503, '<html><head><title>503 Service Temporarily Unavailable</title></head></html>')
await runErr('Q6 HTML 413（请求体太大）', 413, '<html><head><title>413 Request Entity Too Large</title></head></html>')
await runErr('Q7 500 空 body', 500, '')
await runErr('Q8 500 纯文本 "Internal Server Error"', 500, 'Internal Server Error')

// 4) 状态门失效：5xx 但文案带 image/not supported → 会不会走去图重试
{
  calls = []; cancels = []
  scripts = [
    [{ type: 'error', status: 500, message: 'upstream image service: model not supported' }],
    [{ type: 'chunk', data: JSON.stringify({ choices: [{ delta: { content: 'x' }, finish_reason: 'stop' }] }) }],
  ]
  const events: any[] = []
  try {
    for await (const event of streamCustom(
      {
        ...req(),
        messages: [
          { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A' } }, { type: 'text', text: '图' }] },
        ],
      },
      new AbortController().signal
    )) events.push(event)
  } catch {}
  console.log(`\n### Q9 500 + 文案含 image/not supported：chat 次数=${calls.length}（2=走了去图重试而不是瞬时重试）`)
}
