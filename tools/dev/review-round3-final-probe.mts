// 第三轮终检：在稳定工作树（4.5.12，13:24:52）上复跑关键场景 + 补充残余问题。
/* eslint-disable */
// @ts-nocheck
const win: any = {
  chatDisplayPrefs: { read: (_k: string, f: string) => f, save: () => true },
  addEventListener: () => {}, removeEventListener: () => {},
  setTimeout: (fn: any, ms?: number) => setTimeout(fn, (ms ?? 0) >= 1000 ? 40 : (ms ?? 0)),
  clearTimeout: (id: any) => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
}
;(globalThis as any).window = win
;(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
;(globalThis as any).__API_ORIGIN__ = 'https://api.deepseek.com'
let scripts: any[][] = []; let calls: any[] = []; let cancels: string[] = []
let baseUrl = 'https://api.siliconflow.cn/v1'
win.CustomAndroid = {
  getConfig: () => JSON.stringify({ name: 'p', baseUrl, model: 'm', hasKey: true, keyLength: 8 }),
  chat: (id: string, body: string) => {
    const i = calls.length; calls.push(JSON.parse(body))
    ;(scripts[i] ?? []).forEach((ev: any, k: number) => setTimeout(() => win.__customBridgeDeliver?.(id, JSON.stringify(ev)), k + 1))
  },
  cancel: (id: string) => cancels.push(id),
}
const { streamCustom } = await import('../../web/src/services/custom/stream.js')
const { applyEvent, settleReply, canContinueReply, getContextRounds, toRequestMessages } = await import('../../web/src/services/chat/reply.js')
const { describeReply } = await import('../../web/src/services/chat/describe.js')
const { buildReplyView } = await import('../../web/src/services/chat/view.js')

const chunk = (p: any) => ({ type: 'chunk', data: JSON.stringify(p) })
const fin = (r = 'stop') => chunk({ choices: [{ delta: {}, finish_reason: r }] })
const done = { type: 'done', status: 200 }
const err = (status: number, message: string) => ({ type: 'error', status, message })
const req = (thinking = false) => ({ model: 'm', system: 's', messages: [{ role: 'user', content: 'hi' }], thinking })
const imgReq = (thinking = false) => ({ model: 'm', system: 's', thinking, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A' } }, { type: 'text', text: '看图' }] }] })
const seed = () => ({ id: 'r', role: 'assistant', createdAt: 0, status: 'streaming', blocks: [], model: 'm', provider: 'custom', thinking: false, search: false, prefix: true })
const run = async (label: string, sc: any, showView = false) => {
  calls = []; cancels = []; baseUrl = 'https://api.siliconflow.cn/v1'; scripts = sc.scripts
  const events: any[] = []; let error: any = null
  try { for await (const e of streamCustom(sc.request ?? req(), new AbortController().signal)) events.push(e) } catch (e) { error = e }
  let reply: any = seed(); const idx = new Map<number, number>()
  for (const e of events) reply = applyEvent(reply, e, Date.now(), idx)
  reply = settleReply(reply, error ? 'error' : 'done', Date.now(), error ? { kind: error.kind, message: error.message, status: error.status } : undefined)
  console.log(`\n### ${label}`)
  console.log(`  chat=${calls.length} cancel=${cancels.length} err=${error ? JSON.stringify(error.message) : '无'} status=${error?.status} customStatus=${error?.customStatus}`)
  console.log(`  blocks=${JSON.stringify(reply.blocks.map((b: any) => b.type))} stopReason=${reply.stopReason} canContinue=${canContinueReply(reply)} describe=${JSON.stringify(describeReply(reply))}`)
  if (showView) { const v = buildReplyView(reply, false); console.log(`  view.answer=${JSON.stringify(v.answer?.text)}`) }
  if (calls[1]) console.log(`  第2次含图=${JSON.stringify(calls[1].messages).includes('image_url')} keys=${JSON.stringify(Object.keys(calls[1]))}`)
}

await run('A 截断回答（有正文、无 finish_reason、连接正常结束）→ 现在静默当完整', { scripts: [[chunk({ choices: [{ delta: { content: '被截断的半句' } }] }), done]] })
await run('B 只有思考 + finish=length（输出上限被思考吃光）', { request: req(true), scripts: [[chunk({ choices: [{ delta: { reasoning_content: '想了很多' } }] }), fin('length'), done]] }, true)
await run('C 图片拉取失败/太大（不该去图）', { request: imgReq(), scripts: [[err(400, '{"error":{"message":"Invalid image url: failed to fetch image"}}')], [done]] })
await run('D 4.5.12 图片优先：Unsupported parameter: image_detail', { request: imgReq(true), scripts: [[err(400, '{"error":{"message":"Unsupported parameter: image_detail"}}')], [chunk({ choices: [{ delta: { content: '成功' } }] }), fin(), done]] })
await run('E 401（4.5.12 status 不外露）', { scripts: [[err(401, '<html><body>401 Unauthorized</body></html>')], [done]] })
await run('F data:null 心跳', { scripts: [[{ type: 'chunk', data: 'null' }, chunk({ choices: [{ delta: { content: 'ok' } }] }), fin(), done]] })
await run('G HTML 503 重试', { scripts: [[err(503, '<html><title>503 Service Unavailable</title></html>')], [chunk({ choices: [{ delta: { content: 'ok' } }] }), fin(), done]] })
await run('H 5xx 含 image 文案（应 transient 而非去图）', { request: imgReq(), scripts: [[err(500, 'image service unavailable too large')], [chunk({ choices: [{ delta: { content: 'ok' } }] }), fin(), done]] })
await run('I 原生无事件 + 兜底', { scripts: [[]] })
await run('J 一条事件后失联 + 兜底重新计时', { scripts: [[chunk({ choices: [{ delta: { content: 'a' } }] })]] })

// K：thinking-only 错误对上下文的影响（用真实函数验证）
{
  const user: any = { id: 'u1', role: 'user', content: '问题', files: [], createdAt: 1 }
  let reply: any = seed()
  const idx = new Map<number, number>()
  for (const e of [chunk({ choices: [{ delta: { reasoning_content: '想了很久' } }] }), fin('length'), done]) {
    // 模拟 streamCustom 内 runOnce 产出的事件
  }
  // 直接构造：message_delta(length) + thinking block + error
  reply = applyEvent(reply, { type: 'message_start', message: { id: 'x', model: 'm', usage: undefined } }, Date.now(), idx)
  reply = applyEvent(reply, { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }, Date.now(), idx)
  reply = applyEvent(reply, { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '想了很久' } }, Date.now(), idx)
  reply = applyEvent(reply, { type: 'message_delta', delta: { stop_reason: 'max_tokens', stop_sequence: null }, usage: undefined }, Date.now(), idx)
  reply = settleReply(reply, 'error', Date.now(), { kind: 'protocol', message: '模型只返回了思考过程，没有正文回答，请重试或换一个模型' })
  console.log(`\n### K “只有思考”被标 error 后：canContinue=${canContinueReply(reply)} 轮数=${getContextRounds([user, reply]).length} 下一轮请求=${JSON.stringify(toRequestMessages([user, reply], { id: 'u2', role: 'user', content: '下一问', files: [], createdAt: 3 } as any).map((m: any) => (typeof m.content === 'string' ? m.content : '[blocks]')))}`)
}
