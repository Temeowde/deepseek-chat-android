// 第二轮对抗评审探针：验证 4.5.10 的 status 透传、重试/中断/图片/参数拒绝对策。
/* eslint-disable */
// @ts-nocheck

const win: any = {
  chatDisplayPrefs: { read: (_k: string, fallback: string) => fallback, save: () => true },
  addEventListener: () => {},
  removeEventListener: () => {},
  // 把长定时器压短，便于观察桥兜底/重试节奏；延时 >200ms 一律压到 30ms
  setTimeout: (fn: any, ms?: number) => setTimeout(fn, Math.min(ms ?? 0, ms && ms > 200 ? 30 : (ms ?? 0))),
  clearTimeout: (id: any) => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
}
;(globalThis as any).window = win
;(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
;(globalThis as any).__API_ORIGIN__ = 'https://api.deepseek.com'

let scripts: any[][] = []
let calls: any[] = []
let baseUrl = 'https://api.siliconflow.cn/v1'
win.CustomAndroid = {
  getConfig: () =>
    JSON.stringify({ name: 'p', baseUrl, model: 'm', hasKey: true, keyLength: 8 }),
  chat: (id: string, body: string) => {
    const index = calls.length
    calls.push(JSON.parse(body))
    const events = scripts[index] ?? [{ type: 'done' }]
    events.forEach((event: any, offset: number) => {
      setTimeout(() => win.__customBridgeDeliver?.(id, JSON.stringify(event)), offset + 1)
    })
  },
  cancel: () => {},
}

const { streamCustom } = await import('../../web/src/services/custom/stream.js')
const { applyEvent, settleReply } = await import('../../web/src/services/chat/reply.js')
const { describeReply } = await import('../../web/src/services/chat/describe.js')

const baseRequest = () => ({
  model: 'm',
  system: 's',
  messages: [{ role: 'user', content: 'hi' }],
  thinking: true, // 会带思考扩展参数（siliconflow 域名）
})
const chunk = (payload: any) => ({ type: 'chunk', data: JSON.stringify(payload) })
const err = (status: number, message: string) => ({ type: 'error', status, message })
const done = { type: 'done', status: 200 }

const seed = () => ({
  id: 'r', role: 'assistant', createdAt: 0, status: 'streaming', blocks: [],
  model: 'm', provider: 'custom', thinking: false, search: false, prefix: true,
})

const run = async (label: string, scenario: any) => {
  calls = []
  baseUrl = scenario.baseUrl ?? 'https://api.siliconflow.cn/v1'
  scripts = scenario.scripts
  const controller = new AbortController()
  if (scenario.abortAfterMs !== undefined) setTimeout(() => controller.abort(), scenario.abortAfterMs)
  const events: any[] = []
  let error: any = null
  try {
    for await (const event of streamCustom(scenario.request ?? baseRequest(), controller.signal)) {
      events.push(event)
    }
  } catch (caught) {
    error = caught
  }
  let reply: any = seed()
  const indexes = new Map<number, number>()
  for (const event of events) reply = applyEvent(reply, event, Date.now(), indexes)
  const storeError = error
    ? { kind: error.kind, message: error.message, status: error.status }
    : undefined
  reply = settleReply(reply, error ? 'error' : 'done', Date.now(), storeError)
  const notice = describeReply(reply)
  const blocks = reply.blocks.map((b: any) =>
    b.type === 'text' ? `text(${JSON.stringify(b.text)})` : b.type
  )
  console.log(`\n### ${label}`)
  console.log(`  chat 次数: ${calls.length}${calls.length > 1 ? ' <-- 有重试' : ''}  abort=${controller.signal.aborted}`)
  console.log(`  块: ${JSON.stringify(blocks)}`)
  console.log(`  错误: ${error ? `kind=${error.kind} status=${error.status} msg=${JSON.stringify(error.message)}` : '无'}`)
  console.log(`  store error: ${JSON.stringify(storeError)}`)
  console.log(`  describeReply: ${JSON.stringify(notice)}`)
  if (calls[1]) console.log(`  第2次请求 body keys: ${JSON.stringify(Object.keys(calls[1]))}`)
}

// ---------- 上一轮 P0-1：status 闭环 ----------
await run('R1 500 JSON（status 透传 + 中文 + 重试）', {
  scripts: [
    [err(500, '{"error":{"message":"Internal server error"}}')],
    [chunk({ choices: [{ delta: { content: '重试成功' } }] }), done],
  ],
})
await run('R2 500 网关 HTML（status 500）', {
  scripts: [
    [err(500, '<html><head><title>500 Internal Server Error</title></head><body>nginx</body></html>')],
    [chunk({ choices: [{ delta: { content: '重试成功' } }] }), done],
  ],
})
await run('R3 413 网关 HTML', {
  scripts: [[err(413, '<html><head><title>413 Request Entity Too Large</title></head></html>')], [done]],
})
await run('R4 401', { scripts: [[err(401, '{"error":{"message":"Invalid API key"}}')], [done]] })
await run('R5 402', { scripts: [[err(402, '{"error":{"message":"Insufficient Balance"}}')], [done]] })
await run('R6 429 quota 文案', {
  scripts: [
    [err(429, '{"error":{"message":"You exceeded your current quota"}}')],
    [chunk({ choices: [{ delta: { content: '重试成功' } }] }), done],
  ],
})

// ---------- 上一轮 P0-2：中途重试重复 ----------
await run('R7 流中途 Read timed out（已有正文）', {
  scripts: [
    [chunk({ choices: [{ delta: { content: '第一段' } }] }), err(0, '自定义 API 请求失败：Read timed out')],
    [chunk({ choices: [{ delta: { content: '第二次' } }] }), done],
  ],
})
await run('R8 流中途瞬时 429（已有正文）', {
  scripts: [
    [chunk({ choices: [{ delta: { content: '部分' } }] }), chunk({ error: { message: 'Rate limit reached' } })],
    [chunk({ choices: [{ delta: { content: '第二次' } }] }), done],
  ],
})

// ---------- 上一轮 P1-1：去图重试收紧 ----------
const imageRequest = (text = '图里是什么？') => ({
  ...baseRequest(),
  thinking: false,
  messages: [
    {
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
        ...(text ? [{ type: 'text', text }] : []),
      ],
    },
  ],
})
await run('R9 400 image not supported（应去图重试）', {
  request: imageRequest(),
  scripts: [
    [err(400, '{"error":{"message":"image_url is not supported by this model"}}')],
    [chunk({ choices: [{ delta: { content: '无图回答' } }] }), done],
  ],
})
await run('R10 400 unknown variant image_url（DeepSeek 原生报错）', {
  request: imageRequest(),
  scripts: [
    [err(400, '{"error":{"message":"unknown variant `image_url`, expected `text`"}}')],
    [chunk({ choices: [{ delta: { content: '无图回答' } }] }), done],
  ],
})
await run('R11 400 image too large（不该被当不支持）', {
  request: imageRequest(),
  scripts: [
    [err(400, '{"error":{"message":"The image is too large to process"}}')],
    [chunk({ choices: [{ delta: { content: 'x' } }] }), done],
  ],
})
await run('R12 纯图片消息去图后占位文本', {
  request: imageRequest(''),
  scripts: [
    [err(400, '{"error":{"message":"image_url is not supported"}}')],
    [chunk({ choices: [{ delta: { content: 'ok' } }] }), done],
  ],
})

// ---------- 参数被拒重试 ----------
await run('R13 400 Unknown parameter: enable_thinking', {
  scripts: [
    [err(400, '{"error":{"message":"Unknown parameter: enable_thinking"}}')],
    [chunk({ choices: [{ delta: { content: '去掉参数后成功' } }] }), done],
  ],
})
await run('R14 400 Unsupported parameter: image_url（参数+图片冲突）', {
  request: imageRequest(),
  scripts: [
    [err(400, '{"error":{"message":"Unsupported parameter: image_url"}}')],
    [chunk({ choices: [{ delta: { content: 'x' } }] }), done],
  ],
})

// ---------- 中断检测 ----------
await run('R15 finish_reason 正常结束', {
  request: baseRequest(),
  scripts: [
    [
      chunk({ choices: [{ delta: { content: '答案' } }] }),
      chunk({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
      done,
    ],
  ],
})
await run('R16 有正文但 done 前没有 finish_reason（[DONE]-only 供应商）', {
  scripts: [[chunk({ choices: [{ delta: { content: '完整答案' } }] }), done]],
})
await run('R17 完全无正文且无 finish_reason', {
  scripts: [[done]],
})
await run('R18 非流式 JSON 但供应商没给 finish_reason（模拟原生合成 chunk 无 finish）', {
  scripts: [[chunk({ choices: [{ delta: { content: '完整答案' } }] }), done]],
})
await run('R19 只有思考内容、finish_reason=stop（无正文）', {
  request: baseRequest(),
  scripts: [
    [
      chunk({ choices: [{ delta: { reasoning_content: '想了很多' } }] }),
      chunk({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
      done,
    ],
  ],
})

// ---------- 空流（首条消息 title） ----------
await run('R20 首条消息 title 空流', {
  request: { ...baseRequest(), thinking: false, title: '标题' },
  scripts: [[done]],
})

// ---------- 桥兜底定时器 ----------
{
  calls = []
  baseUrl = 'https://api.siliconflow.cn/v1'
  scripts = [[]]
  const controller = new AbortController()
  const events: any[] = []
  let error: any = null
  const started = Date.now()
  try {
    for await (const event of streamCustom(baseRequest(), controller.signal)) events.push(event)
  } catch (caught) {
    error = caught
  }
  console.log(`\n### R21 原生一直不回调（无事件）`)
  console.log(`  耗时 ${Date.now() - started}ms  错误: ${error ? `kind=${error.kind} msg=${JSON.stringify(error.message)}` : '无'}`)
}

{
  calls = []
  scripts = [[chunk({ choices: [{ delta: { content: 'a' } }] })]] // 只有一条事件，随后再无任何事件/终止
  const controller = new AbortController()
  const events: any[] = []
  let error: any = null
  const started = Date.now()
  const timer = setTimeout(() => controller.abort(), 400)
  try {
    for await (const event of streamCustom(baseRequest(), controller.signal)) events.push(event)
  } catch (caught) {
    error = caught
  } finally {
    clearTimeout(timer)
  }
  console.log(`\n### R22 收到一条事件后原生失联（定时器是否重新计时）`)
  console.log(`  耗时 ${Date.now() - started}ms  abort=${controller.signal.aborted} 错误: ${JSON.stringify(error?.message)}`)
}
