// 只读对抗评审用临时探针 3：把真实供应商常见错误体逐个喂给 custom/stream.ts，
// 看「中文翻译 + 是否重试」的最终结果（status 由原生 deliverError 给出但 JS 丢弃）。
/* eslint-disable */
// @ts-nocheck

const win: any = {
  chatDisplayPrefs: { read: (_k: string, fallback: string) => fallback, save: () => true },
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: (fn: any, ms?: number) => setTimeout(fn, ms),
  clearTimeout: (id: any) => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
}
;(globalThis as any).window = win
;(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
;(globalThis as any).__API_ORIGIN__ = 'https://api.deepseek.com'

let scripts: any[][] = []
let calls: any[] = []
win.CustomAndroid = {
  getConfig: () =>
    JSON.stringify({ name: 'p', baseUrl: 'https://api.x.com/v1', model: 'm', hasKey: true, keyLength: 8 }),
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

const run = async (label: string, status: number, body: string) => {
  calls = []
  scripts = [
    [{ type: 'error', status, message: body }],
    [
      { type: 'chunk', data: JSON.stringify({ choices: [{ delta: { content: '第二次成功' } }] }) },
      { type: 'done', status: 200 },
    ],
  ]
  const events: any[] = []
  let error: any = null
  try {
    for await (const event of streamCustom(
      { model: 'm', system: 's', messages: [{ role: 'user', content: 'hi' }], thinking: false },
      new AbortController().signal
    )) {
      events.push(event)
    }
  } catch (caught) {
    error = caught
  }
  const retried = calls.length > 1
  console.log(`\n[${status}] ${label}`)
  console.log(`  重试: ${retried ? '是' : '否'}   最终: ${error ? `错误「${error.message}」` : '成功'}`)
}

await run('DeepSeek 官方常见错误体（模型写错）', 400, '{"error":{"message":"Model Not Exist"}}')
await run('OpenAI 风格 404', 404, '{"error":{"message":"The model `gpt-4o` does not exist"}}')
await run('DeepSeek 401', 401, '{"error":{"message":"Authentication Fails, Your api key: ****abcd is invalid"}}')
await run('429 TPM 限流（无 rate limit 字样）', 429, '{"error":{"message":"TPM limit exceeded for this key"}}')
await run('429 日配额（quota 字样）', 429, '{"error":{"message":"You exceeded your current quota"}}')
await run('403 地区限制', 403, '{"error":{"message":"Access denied. Country, region, or territory not supported"}}')
await run('400 未知字段 enable_thinking', 400, '{"error":{"message":"Unknown parameter: enable_thinking"}}')
await run('413 nginx 网关', 413, '<html><head><title>413 Request Entity Too Large</title></head><body>nginx</body></html>')
await run('SSL 证书错误（原生 IOException 文案）', 0, '自定义 API 请求失败：javax.net.ssl.SSLHandshakeException: Chain validation failed')
await run('502 纯文本', 502, 'Service Unavailable')
await run('402 Payment Required', 402, '{"error":{"message":"Payment Required"}}')
await run('400 Invalid image url（链接失效）', 400, '{"error":{"message":"Invalid image url: failed to fetch image"}}')
await run('400 图片尺寸过小', 400, '{"error":{"message":"The image dimension must be at least 200px in each direction"}}')
await run('400 content 不能为空（去图重试可能触发）', 400, '{"error":{"message":"Invalid request: messages[1].content must not be empty"}}')
await run('429 上下文/请求过长', 429, '{"error":{"message":"Request too large: 40000 tokens exceeds limit"}}')
