// 第三轮复审探针：验证 4.5.11 的四个回归修复 + 新改动是否有新回归。
/* eslint-disable */
// @ts-nocheck

// 长定时器统一压成 40ms（bridge idle 300000、retry 1200 都走这里），事件间隔用 1~10ms 保证不误触
const win: any = {
  chatDisplayPrefs: { read: (_k: string, f: string) => f, save: () => true },
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: (fn: any, ms?: number) => setTimeout(fn, (ms ?? 0) >= 1000 ? 40 : (ms ?? 0)),
  clearTimeout: (id: any) => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
}
;(globalThis as any).window = win
;(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
;(globalThis as any).__API_ORIGIN__ = 'https://api.deepseek.com'

let scripts: any[][] = []
let calls: any[] = []
let cancels: string[] = []
let baseUrl = 'https://api.siliconflow.cn/v1'
win.CustomAndroid = {
  getConfig: () => JSON.stringify({ name: 'p', baseUrl, model: 'm', hasKey: true, keyLength: 8 }),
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
const { applyEvent, settleReply, getContextRounds, toRequestMessages } = await import(
  '../../web/src/services/chat/reply.js'
)
const { describeReply } = await import('../../web/src/services/chat/describe.js')

const chunk = (p: any) => ({ type: 'chunk', data: JSON.stringify(p) })
const rawChunk = (data: string) => ({ type: 'chunk', data })
const finishChunk = (reason = 'stop') => chunk({ choices: [{ delta: {}, finish_reason: reason }] })
const done = { type: 'done', status: 200 }
const err = (status: number, message: string) => ({ type: 'error', status, message })
const baseReq = (thinking = false) => ({
  model: 'm', system: 's', messages: [{ role: 'user', content: 'hi' }], thinking,
})
const imageReq = (thinking = false) => ({
  model: 'm', system: 's', thinking,
  messages: [
    { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A' } }, { type: 'text', text: '图里是什么' }] },
  ],
})
const seed = () => ({
  id: 'r', role: 'assistant', createdAt: 0, status: 'streaming', blocks: [],
  model: 'm', provider: 'custom', thinking: false, search: false, prefix: true,
})

const run = async (label: string, scenario: any) => {
  calls = []; cancels = []
  baseUrl = scenario.baseUrl ?? 'https://api.siliconflow.cn/v1'
  scripts = scenario.scripts
  const controller = new AbortController()
  if (scenario.abortAfterMs !== undefined) setTimeout(() => controller.abort(), scenario.abortAfterMs)
  const events: any[] = []
  let error: any = null
  const started = Date.now()
  try {
    for await (const e of streamCustom(scenario.request ?? baseReq(), controller.signal)) events.push(e)
  } catch (e) {
    error = e
  }
  let reply: any = seed()
  const indexes = new Map<number, number>()
  for (const e of events) reply = applyEvent(reply, e, Date.now(), indexes)
  reply = settleReply(reply, error ? 'error' : 'done', Date.now(), error ? { kind: error.kind, message: error.message, status: error.status } : undefined)
  const notice = describeReply(reply)
  const blocks = reply.blocks.map((b: any) => (b.type === 'text' ? `text(${JSON.stringify(b.text)})` : b.type))
  console.log(`\n### ${label}`)
  console.log(`  chat=${calls.length} cancel=${cancels.length} ${Date.now() - started}ms 块=${JSON.stringify(blocks)}`)
  console.log(`  错误: ${error ? `kind=${error.kind} status=${error.status} msg=${JSON.stringify(error.message)}` : '无'}`)
  console.log(`  describe=${JSON.stringify(notice)}`)
  if (calls[1]) console.log(`  第2次请求含图=${JSON.stringify(calls[1].messages).includes('image_url')} keys=${JSON.stringify(Object.keys(calls[1]))}`)
}

// ---------- 1. HTML 5xx 重试 + 翻译 ----------
await run('T1 HTML 500 网关页', {
  scripts: [[err(500, '<html><head><title>500 Internal Server Error</title></head></html>')],
    [chunk({ choices: [{ delta: { content: '重试成功' } }] }), finishChunk(), done]],
})
await run('T2 HTML 413', { scripts: [[err(413, '<html><head><title>413 Request Entity Too Large</title></head></html>')], [done]] })
await run('T3 HTML 401', { scripts: [[err(401, '<html><body>401 Unauthorized</body></html>')], [done]] })
await run('T4 500 纯文本 "Internal Server Error"（应重试）', {
  scripts: [[err(500, 'Internal Server Error')], [chunk({ choices: [{ delta: { content: 'ok' } }] }), finishChunk(), done]],
})

// ---------- 2. 重试顺序：transient 优先于 image ----------
await run('T5 500 且文案含 image/not supported（应先 5xx 重试，不丢图）', {
  request: imageReq(),
  scripts: [
    [err(500, 'upstream image service: model not supported')],
    [chunk({ choices: [{ delta: { content: 'ok' } }] }), finishChunk(), done],
  ],
})

// ---------- 3. 图片判定补回 ----------
await run('T6 400 unknown variant image_url（应去图重试）', {
  request: imageReq(),
  scripts: [
    [err(400, '{"error":{"message":"unknown variant `image_url`, expected `text`"}}')],
    [chunk({ choices: [{ delta: { content: '无图回答' } }] }), finishChunk(), done],
  ],
})
await run('T7 400 image too large（不该去图重试）', {
  request: imageReq(),
  scripts: [[err(400, '{"error":{"message":"The image is too large to process"}}')], [done]],
})
await run('T8 400 Invalid content type image（应去图）', {
  request: imageReq(),
  scripts: [
    [err(400, '{"error":{"message":"Invalid content type: image_url is not allowed"}}')],
    [chunk({ choices: [{ delta: { content: '无图' } }] }), finishChunk(), done],
  ],
})
await run('T9 400 纯图占位', {
  request: { model: 'm', system: 's', thinking: false, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A' } }] }] },
  scripts: [
    [err(400, '{"error":{"message":"image_url is not supported"}}')],
    [chunk({ choices: [{ delta: { content: 'ok' } }] }), finishChunk(), done],
  ],
})

// ---------- 4. sawFinish 误伤已移除 ----------
await run('T10 有正文+done 但无 finish_reason（应成功）', {
  scripts: [[chunk({ choices: [{ delta: { content: '完整答案' } }] }), done]],
})
await run('T11 非流式 JSON 缺 finish_reason（应成功）', {
  scripts: [[chunk({ choices: [{ delta: { content: '完整答案' } }] }), done]],
})

// ---------- 5. 空流 / 只有思考 ----------
await run('T12 只有思考（thinking=true）', {
  request: baseReq(true),
  scripts: [
    [chunk({ choices: [{ delta: { reasoning_content: '想了很多' } }] }), finishChunk(), done],
  ],
})
await run('T13 只有思考（thinking=false，translator 会丢 reasoning）', {
  request: baseReq(false),
  scripts: [[chunk({ choices: [{ delta: { reasoning_content: '想了很多' } }] }), finishChunk(), done]],
})
await run('T14 首条消息 title 空流', {
  request: { ...baseReq(), title: '标题' },
  scripts: [[done]],
})
await run('T15 只有思考 + finish_reason=length（被输出上限截断）', {
  request: baseReq(true),
  scripts: [
    [chunk({ choices: [{ delta: { reasoning_content: '想了很多' } }] }), finishChunk('length'), done],
  ],
})

// ---------- 6. 中途错误 / 无重复重试 ----------
await run('T16 已有思考后流中断（不该重试、不该重复）', {
  request: baseReq(true),
  scripts: [
    [chunk({ choices: [{ delta: { reasoning_content: '第一轮思考' } }] }), err(0, '自定义 API 请求失败：Read timed out')],
    [chunk({ choices: [{ delta: { reasoning_content: '第二轮思考' } }] }), chunk({ choices: [{ delta: { content: 'x' } }] }), finishChunk(), done],
  ],
})
await run('T17 已有正文后流中断（不该重试）', {
  scripts: [[chunk({ choices: [{ delta: { content: '部分' } }] }), err(0, '自定义 API 请求失败：Read timed out')], [done]],
})

// ---------- 7. 参数被拒 + 图片 的互斥顺序 ----------
await run('T18 400 Unsupported parameter: image_url（thinking 扩展存在）', {
  request: imageReq(true),
  scripts: [
    [err(400, '{"error":{"message":"Unsupported parameter: image_url"}}')],
    [chunk({ choices: [{ delta: { content: '成功' } }] }), finishChunk(), done],
    [chunk({ choices: [{ delta: { content: '成功' } }] }), finishChunk(), done],
  ],
})
await run('T19 400 Unknown parameter: enable_thinking（param 重试）', {
  request: baseReq(true),
  scripts: [
    [err(400, '{"error":{"message":"Unknown parameter: enable_thinking"}}')],
    [chunk({ choices: [{ delta: { content: '去掉参数成功' } }] }), finishChunk(), done],
  ],
})
await run('T20 429 + 图片（应 transient 重试，不丢图）', {
  request: imageReq(),
  scripts: [
    [err(429, '{"error":{"message":"rate limit exceeded"}}')],
    [chunk({ choices: [{ delta: { content: 'ok' } }] }), finishChunk(), done],
  ],
})

// ---------- 8. data:null 防护 ----------
await run('T21 data: null 心跳行', {
  scripts: [[rawChunk('null'), chunk({ choices: [{ delta: { content: 'ok' } }] }), finishChunk(), done]],
})
await run('T22 data: 1 / "ping" 非法 JSON 行', {
  scripts: [[rawChunk('ping'), chunk({ choices: [{ delta: { content: 'ok' } }] }), finishChunk(), done]],
})

// ---------- 9. bridge 兜底定时器 ----------
await run('T23 原生完全无事件（应 5min 兜底 + cancel）', { scripts: [[]] })
await run('T24 一条事件后原生失联（重新 arm 后应兜底 + cancel）', {
  scripts: [[chunk({ choices: [{ delta: { content: 'a' } }] })]],
})
await run('T25 连续事件（不应误超时）', {
  scripts: [[
    chunk({ choices: [{ delta: { content: 'a' } }] }),
    chunk({ choices: [{ delta: { content: 'b' } }] }),
    chunk({ choices: [{ delta: { content: 'c' } }] }),
    finishChunk(),
    done,
  ]],
})

// ---------- 10. 只有思考而报错 → 上下文是否又被整轮丢弃 ----------
{
  const user: any = { id: 'u1', role: 'user', content: '问题', files: [], createdAt: 1 }
  const reply: any = settleReply(
    { id: 'a1', role: 'assistant', createdAt: 2, status: 'streaming', blocks: [], model: 'm', provider: 'custom', thinking: true, search: false, prefix: true },
    'error',
    Date.now(),
    { kind: 'protocol', message: '模型只返回了思考过程，没有正文回答，请重试或换一个模型' }
  )
  reply.blocks = [{ type: 'thinking', thinking: '想了很多', signature: '', startedAt: 1, endedAt: 2 }]
  console.log(`\n### T26 “只返回思考”被标 error 后对上下文的影响`)
  console.log(`  getContextRounds=${getContextRounds([user, reply]).length} toRequestMessages=${JSON.stringify(toRequestMessages([user, reply], { id: 'u2', role: 'user', content: '下一问', files: [], createdAt: 3 } as any).map((m: any) => (typeof m.content === 'string' ? m.content : '[blocks]')))}`)
}
