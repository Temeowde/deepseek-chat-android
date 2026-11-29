// 补充：5xx 且文案含 image / 参数被拒+图片 的优先级测试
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
const chunk = (p: any) => ({ type: 'chunk', data: JSON.stringify(p) })
const done = { type: 'done', status: 200 }
const imgReq = () => ({
  model: 'm', system: 's', thinking: false,
  messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A' } }, { type: 'text', text: '图' }] }],
})
const run = async (label: string, request: any, scriptList: any[][]) => {
  calls = []
  scripts = scriptList
  const events: any[] = []
  let error: any = null
  try {
    for await (const e of streamCustom(request, new AbortController().signal)) events.push(e)
  } catch (e) {
    error = e
  }
  const second = calls[1]?.messages?.find((m: any) => m.role === 'user')
  console.log(`\n${label}`)
  console.log(`  chat=${calls.length} err=${JSON.stringify(error?.message)}`)
  if (calls[1]) console.log(`  第2次 user content=${JSON.stringify(second?.content)}`)
}
await run('Q9 500 + 文案含 image/not supported', imgReq(), [
  [{ type: 'error', status: 500, message: 'upstream image service: model not supported' }],
  [chunk({ choices: [{ delta: { content: '成功' } }] }), chunk({ choices: [{ delta: {}, finish_reason: 'stop' }] }), done],
])
await run('Q10 400 Unsupported parameter: image_url', imgReq(), [
  [{ type: 'error', status: 400, message: 'Unsupported parameter: image_url' }],
  [chunk({ choices: [{ delta: { content: '成功' } }] }), chunk({ choices: [{ delta: {}, finish_reason: 'stop' }] }), done],
  [chunk({ choices: [{ delta: { content: '成功' } }] }), chunk({ choices: [{ delta: {}, finish_reason: 'stop' }] }), done],
])
