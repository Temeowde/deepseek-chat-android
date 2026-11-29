// 只读对抗评审用临时探针：驱动真实 web/src/services/custom/stream.ts，
// 用假的 window.CustomAndroid 回放第三方供应商可能返回的事件序列。
// 不修改仓库文件，不联网。
/* eslint-disable */
// @ts-nocheck

// ---- 环境垫片：settings.ts / i18n 在模块加载期会读 window / localStorage ----
const win: any = {
  chatDisplayPrefs: { read: (_k: string, fallback: string) => fallback, save: () => true },
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: (fn: any, ms?: number) => setTimeout(fn, ms),
  clearTimeout: (id: any) => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
}
;(globalThis as any).window = win
;(globalThis as any).localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
}
;(globalThis as any).__API_ORIGIN__ = 'https://api.deepseek.com'

// ---- 桥：记录每次 native chat 的请求体，并按时序回放事件 ----
let scripts: any[][] = []
let calls: { body: any; method: string }[] = []
const chatCalls: string[] = []
win.CustomAndroid = {
  getConfig: () =>
    JSON.stringify({
      name: 'probe',
      baseUrl: 'https://api.example.com/v1',
      model: 'probe-model',
      hasKey: true,
      keyLength: 12,
    }),
  chat: (id: string, body: string) => {
    const index = calls.length
    calls.push({ method: 'chat', body: JSON.parse(body) })
    chatCalls.push(id)
    const events = scripts[index] ?? []
    events.forEach((event, offset) => {
      setTimeout(() => {
        win.__customBridgeDeliver?.(id, JSON.stringify(event))
      }, offset + 1)
    })
  },
  cancel: () => {},
}

const { streamCustom } = await import('../../web/src/services/custom/stream.js')
const { applyEvent, settleReply } = await import('../../web/src/services/chat/reply.js')

type Scenario = {
  name: string
  request: any
  scripts: any[][]
  /** abort 在等待多久后触发 */
  abortAfterMs?: number
}

const baseRequest = () => ({
  model: 'probe-model',
  system: 'You are a helpful assistant.',
  messages: [{ role: 'user', content: '你好' }],
  thinking: false,
})

const replySeed = () => ({
  id: 'reply-1',
  role: 'assistant',
  createdAt: 0,
  status: 'streaming',
  blocks: [],
  model: 'probe-model',
  provider: 'custom',
  thinking: false,
  search: false,
  prefix: true,
})

const chunk = (payload: any) => ({ type: 'chunk', data: JSON.stringify(payload) })
const errorEvent = (message: string, status?: number) => ({
  type: 'error',
  status: status ?? 0,
  message,
})
const doneEvent = { type: 'done', status: 200 }

const runScenario = async (scenario: Scenario) => {
  calls = []
  scripts = scenario.scripts
  const controller = new AbortController()
  if (scenario.abortAfterMs !== undefined) {
    setTimeout(() => controller.abort(), scenario.abortAfterMs)
  }
  const events: any[] = []
  let error: any = null
  try {
    for await (const event of streamCustom(scenario.request, controller.signal)) {
      events.push(event)
    }
  } catch (caught) {
    error = caught
  }
  let reply = replySeed()
  const indexes = new Map<number, number>()
  for (const event of events) {
    reply = applyEvent(reply, event, Date.now(), indexes)
  }
  reply = settleReply(reply, error ? 'error' : 'done', Date.now())
  const blocks = reply.blocks.map((block: any) =>
    block.type === 'text' ? `text(${JSON.stringify(block.text)})` : block.type
  )
  const secondBody = calls[1]?.body
  const firstBody = calls[0]?.body
  const userContents = (body: any) =>
    JSON.stringify((body?.messages ?? []).map((m: any) => ({ role: m.role, content: m.content })))
  console.log(`\n### ${scenario.name}`)
  console.log(`  native chat 次数: ${calls.length}${calls.length > 1 ? '  <-- 发生了重试' : ''}`)
  console.log(`  事件数: ${events.length}`)
  console.log(`  回复块: ${JSON.stringify(blocks)}`)
  console.log(`  错误: ${error ? `${error.kind ?? ''} ${JSON.stringify(error.message)} status=${error.status}` : '无'}`)
  if (secondBody) console.log(`  第二次请求 messages: ${userContents(secondBody)}`)
  if (firstBody && scenario.name.includes('思考')) console.log(`  第一次请求 body=${JSON.stringify(firstBody)}`)
}

// A. 供应商 5xx（body 是常见 JSON，没有字面 "HTTP 5xx"）
await runScenario({
  name: 'A 500 JSON 通用错误体',
  request: baseRequest(),
  scripts: [[errorEvent('{"error":{"message":"Internal server error"}}', 500)], [{ type: 'done' }]],
})

// B. 5xx 网关 HTML 错误页
await runScenario({
  name: 'B 500 nginx HTML 错误页',
  request: baseRequest(),
  scripts: [
    [
      errorEvent(
        '<html><head><title>500 Internal Server Error</title></head><body>nginx</body></html>',
        500
      ),
    ],
    [{ type: 'done' }],
  ],
})

// C. 5xx 但错误体里恰好有 "HTTP 503" 字样
await runScenario({
  name: 'C 503 但 body 含 HTTP 503 字样',
  request: baseRequest(),
  scripts: [
    [errorEvent('{"error":{"message":"HTTP 503 Service Unavailable"}}', 503)],
    [chunk({ choices: [{ delta: { content: '重试成功' } }] }), doneEvent],
  ],
})

// D. 429 限流（常见 OpenAI 文案）
await runScenario({
  name: 'D 429 Rate limit',
  request: baseRequest(),
  scripts: [
    [errorEvent('{"error":{"message":"Rate limit reached for requests"}}', 429)],
    [chunk({ choices: [{ delta: { content: '重试成功' } }] }), doneEvent],
  ],
})

// E. 429 但文案是 quota（很多供应商混用）
await runScenario({
  name: 'E 429 quota exceeded',
  request: baseRequest(),
  scripts: [
    [errorEvent('{"error":{"message":"You exceeded your current quota, please check your plan"}}', 429)],
    [chunk({ choices: [{ delta: { content: '重试成功' } }] }), doneEvent],
  ],
})

// F. 401 Key 无效
await runScenario({
  name: 'F 401 Incorrect API key',
  request: baseRequest(),
  scripts: [
    [errorEvent('{"error":{"message":"Incorrect API key provided: sk-xxx"}}', 401)],
    [chunk({ choices: [{ delta: { content: '重试成功' } }] }), doneEvent],
  ],
})

// G. 402 余额不足
await runScenario({
  name: 'G 402 Insufficient Balance',
  request: baseRequest(),
  scripts: [[errorEvent('{"error":{"message":"Insufficient Balance"}}', 402)], [doneEvent]],
})

// H. 404 模型不存在（常见 "does not exist" 说法）
await runScenario({
  name: 'H 404 model does not exist',
  request: baseRequest(),
  scripts: [
    [errorEvent('{"error":{"message":"The model `gpt-5` does not exist"}}', 404)],
    [doneEvent],
  ],
})

// I. 404 空错误体 / 只有 Not Found
await runScenario({
  name: 'I 404 Not Found',
  request: baseRequest(),
  scripts: [[errorEvent('{"error":{"message":"Not Found"}}', 404)], [doneEvent]],
})

// J. 图片被供应商以“太大/非法”拒绝：会被当成“模型不支持图片”并静默去图重试
await runScenario({
  name: 'J 图片过大被当成不支持图片',
  request: {
    ...baseRequest(),
    messages: [
      {
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } },
          { type: 'text', text: '这张截图里是什么错误？' },
        ],
      },
    ],
  },
  scripts: [
    [errorEvent('{"error":{"message":"The image is too large to process"}}', 400)],
    [chunk({ choices: [{ delta: { content: '（没有看到图片时编出来的回答）' } }] }), doneEvent],
  ],
})

// K. 纯图片消息去图重试后 content 变成空数组
await runScenario({
  name: 'K 纯图片消息 stripImages 后',
  request: {
    ...baseRequest(),
    messages: [
      { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'AAAA' } }] },
    ],
  },
  scripts: [
    [errorEvent('{"error":{"message":"image_url is not supported by this model"}}', 400)],
    [chunk({ choices: [{ delta: { content: 'ok' } }] }), doneEvent],
  ],
})

// L. 流到一半读超时：重试会把两次内容拼进同一条回复
await runScenario({
  name: 'L 流中途 Read timed out 重试',
  request: baseRequest(),
  scripts: [
    [chunk({ choices: [{ delta: { content: '第一段：' } }] }), errorEvent('自定义 API 请求失败：Read timed out')],
    [chunk({ choices: [{ delta: { content: '第二段完整回答' } }] }), doneEvent],
  ],
})

// M. 新会话首条消息（带本地标题）空流：静默成功
await runScenario({
  name: 'M 首条消息 + title 的空流',
  request: { ...baseRequest(), title: '你好' },
  scripts: [[doneEvent]],
})

// N. 无 title 的空流
await runScenario({
  name: 'N 普通请求空流',
  request: baseRequest(),
  scripts: [[doneEvent]],
})

// O. chunk.error 是字符串
await runScenario({
  name: 'O chunk 内 error 为字符串',
  request: baseRequest(),
  scripts: [
    [chunk({ error: 'Rate limit reached for requests' }), doneEvent],
    [chunk({ choices: [{ delta: { content: '重试成功' } }] }), doneEvent],
  ],
})

// P. 供应商回非流式 JSON，但状态是 text/plain / 无 Content-Type → 走的是逐行 chunk 路径
await runScenario({
  name: 'P 非流式 message 形态被当成 chunk',
  request: baseRequest(),
  scripts: [
    [chunk({ id: 'x', choices: [{ message: { content: '完整回答在这里' }, finish_reason: 'stop' }] }), doneEvent],
    [doneEvent],
  ],
})

// Q. 老版 completions 接口 choices[0].text
await runScenario({
  name: 'Q choices[0].text（completions 老接口）',
  request: baseRequest(),
  scripts: [[chunk({ choices: [{ text: 'Hello from completions' }] }), doneEvent], [doneEvent]],
})

// R. 只返回 reasoning_content 而思考开关关闭
await runScenario({
  name: 'R 只有 reasoning 且 thinking=false',
  request: baseRequest(),
  scripts: [
    [chunk({ choices: [{ delta: { reasoning_content: '我在想……' } }] }), doneEvent],
    [doneEvent],
  ],
})

// S. 思考开关打开时的 reasoning
await runScenario({
  name: 'S 思考 reasoning（thinking=true）',
  request: { ...baseRequest(), thinking: true },
  scripts: [
    [chunk({ choices: [{ delta: { reasoning_content: '我在想……' } }] }), chunk({ choices: [{ delta: { content: '答案' } }] }), doneEvent],
    [doneEvent],
  ],
})

// T. finish_reason: stop 但没有内容（模型空输出）
await runScenario({
  name: 'T finish_reason 无内容',
  request: baseRequest(),
  scripts: [
    [chunk({ choices: [{ delta: {}, finish_reason: 'stop' }] }), doneEvent],
    [doneEvent],
  ],
})

// U. 429 重试等待期间用户点停止
await runScenario({
  name: 'U 重试等待中停止',
  request: baseRequest(),
  abortAfterMs: 300,
  scripts: [
    [errorEvent('{"error":{"message":"Rate limit reached for requests"}}', 429)],
    [chunk({ choices: [{ delta: { content: '不该出现的第二次' } }] }), doneEvent],
  ],
})
