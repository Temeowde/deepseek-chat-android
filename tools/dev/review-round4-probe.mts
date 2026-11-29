// 第四轮复核：前端 markIncomplete / sanitizeDetail / toast / null 防护 / 空流与思考-only 收尾。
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
  getConfig: () => JSON.stringify({ name: 'p', baseUrl: 'https://api.siliconflow.cn/v1', model: 'm', hasKey: true, keyLength: 8 }),
  chat: (id: string, body: string) => {
    const i = calls.length; calls.push(JSON.parse(body))
    ;(scripts[i] ?? []).forEach((ev: any, k: number) => setTimeout(() => win.__customBridgeDeliver?.(id, JSON.stringify(ev)), k + 1))
  },
  cancel: () => {},
}
const { streamCustom } = await import('../../web/src/services/custom/stream.js')
const { applyEvent, settleReply, canContinueReply, getContextRounds, toRequestMessages } = await import('../../web/src/services/chat/reply.js')
const { describeReply } = await import('../../web/src/services/chat/describe.js')
const { useToast } = await import('../../web/src/components/base/toastState.js')

const chunk = (p: any) => ({ type: 'chunk', data: JSON.stringify(p) })
const fin = (r = 'stop') => chunk({ choices: [{ delta: {}, finish_reason: r }] })
const err = (status: number, message: string) => ({ type: 'error', status, message })
const req = (thinking = false) => ({ model: 'm', system: 's', messages: [{ role: 'user', content: 'hi' }], thinking })
const imgReq = () => ({ model: 'm', system: 's', thinking: false, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A' } }, { type: 'text', text: '看图' }] }] })
const seed = (t = false) => ({ id: 'r', role: 'assistant', createdAt: 0, status: 'streaming', blocks: [], model: 'm', provider: 'custom', thinking: t, search: false, prefix: true })

const run = async (label: string, request: any, list: any[][], opts: any = {}) => {
  calls = []; scripts = list
  const events: any[] = []; let error: any = null
  try { for await (const e of streamCustom(request, new AbortController().signal)) events.push(e) } catch (e) { error = e }
  let reply: any = seed(!!request.thinking); const idx = new Map<number, number>()
  for (const e of events) reply = applyEvent(reply, e, Date.now(), idx)
  reply = settleReply(reply, error ? 'error' : 'done', Date.now(), error ? { kind: error.kind, message: error.message, status: error.status } : undefined)
  const rounds = getContextRounds([{ id: 'u', role: 'user', content: 'q', files: [], createdAt: 1 }, reply])
  console.log(`\n### ${label}`)
  console.log(`  err=${error ? JSON.stringify(error.message) : '无'}  blocks=${JSON.stringify(reply.blocks.map((b: any) => b.type))}`)
  console.log(`  status=${reply.status} stopReason=${reply.stopReason} canContinue=${canContinueReply(reply)} rounds=${rounds.length} describe=${JSON.stringify(describeReply(reply))}`)
  if (opts.toast) console.log(`  toast=${JSON.stringify(useToast.getState().message)}`)
}

// 1 complete=false → 继续生成
await run('1 done.complete=false（流被掐断）', req(), [[chunk({ choices: [{ delta: { content: '半句' } }] }), { type: 'done', status: 200, complete: false }]])
// 2 complete=true → 正常
await run('2 done.complete=true', req(), [[chunk({ choices: [{ delta: { content: '完整' } }] }), { type: 'done', status: 200, complete: true }]])
// 3 老桥/非流式 JSON 无 complete → 正常
await run('3 done 无 complete 字段', req(), [[chunk({ choices: [{ delta: { content: '完整' } }] }), { type: 'done', status: 200 }]])
// 4 complete=false + 只有思考 → 不报错、继续生成
await run('4 complete=false + 只有思考', req(true), [[chunk({ choices: [{ delta: { reasoning_content: '想了很久' } }] }), { type: 'done', status: 200, complete: false }]])
// 5 complete=false + 空 → 空流报错
await run('5 complete=false + 空流', req(), [[{ type: 'done', status: 200, complete: false }]])
// 6 HTML 错误 sanitize
await run('6 HTML 500（剥标签后展示）', req(), [[err(500, '<html><head><title>500 Internal Server Error</title></head><body>nginx</body></html>')], [{ type: 'done', status: 200 }]])
// 7 HTML 401
await run('7 HTML 401', req(), [[err(401, '<html><body><h1>401 Unauthorized</h1></body></html>')], [{ type: 'done' }]])
// 8 非 HTML 但含尖括号（别把有用信息吃掉）
await run('8 detail 含尖括号非 HTML', req(), [[err(400, '{"error":{"message":"max output tokens < 4096 > limit"}}')], [{ type: 'done' }]])
// 9 data:null 防护
await run('9 data: null 心跳行', req(), [[{ type: 'chunk', data: 'null' }, chunk({ choices: [{ delta: { content: 'ok' } }] }), fin(), { type: 'done', status: 200, complete: true }]])
// 10 图片降级 toast（应恰好一次）
await run('10 图片去图成功 → toast', imgReq(), [[err(400, '{"error":{"message":"image_url is not supported by this model"}}')], [chunk({ choices: [{ delta: { content: '无图回答' } }] }), fin(), { type: 'done', status: 200, complete: true }]], { toast: true })
// 11 参数降级 toast
await run('11 参数被拒 → toast', req(true), [[err(400, '{"error":{"message":"Unknown parameter: enable_thinking"}}')], [chunk({ choices: [{ delta: { content: '无思考回答' } }] }), fin(), { type: 'done', status: 200, complete: true }]], { toast: true })
