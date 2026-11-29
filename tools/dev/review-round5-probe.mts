// 第五轮：前端侧验收（逐条投递后的正常出字、complete=false→继续、complete=true 正常、toast 去重、sanitize 新规则）。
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
const { useToast } = await import('../../web/src/components/base/toastState.js')
const chunk = (p: any) => ({ type: 'chunk', data: JSON.stringify(p) })
const fin = () => chunk({ choices: [{ delta: {}, finish_reason: 'stop' }] })
const err = (status: number, message: string) => ({ type: 'error', status, message })
const req = (thinking = false) => ({ model: 'm', system: 's', messages: [{ role: 'user', content: 'hi' }], thinking })
const imgReq = () => ({ model: 'm', system: 's', thinking: false, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'A' } }, { type: 'text', text: '看图' }] }] })
const seed = () => ({ id: 'r', role: 'assistant', createdAt: 0, status: 'streaming', blocks: [], model: 'm', provider: 'custom', thinking: false, search: false, prefix: true })
const run = async (label: string, request: any, list: any[][]) => {
  calls = []; scripts = list
  const events: any[] = []; let error: any = null
  try { for await (const e of streamCustom(request, new AbortController().signal)) events.push(e) } catch (e) { error = e }
  let reply: any = seed(); const idx = new Map<number, number>()
  for (const e of events) reply = applyEvent(reply, e, Date.now(), idx)
  reply = settleReply(reply, error ? 'error' : 'done', Date.now(), error ? { kind: error.kind, message: error.message, status: error.status } : undefined)
  const text = reply.blocks.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('')
  console.log(`\n### ${label}\n  err=${error ? JSON.stringify(error.message) : '无'} text=${JSON.stringify(text)} status=${reply.status} stopReason=${reply.stopReason} canContinue=${canContinueReply(reply)}`)
  console.log(`  describe=${JSON.stringify(describeReply(reply))} toast=${JSON.stringify(useToast.getState().message)}`)
}

// 1) 无空行 SSE 逐条投递（原生 4.5.16 的输出形态）→ 应正常出字
await run('1 逐条 chunk（无空行 SSE 修复后的原生形态）', req(), [
  [chunk({ choices: [{ delta: { content: 'A' }, finish_reason: null }] }), chunk({ choices: [{ delta: { content: 'B' }, finish_reason: null }] }), fin(), { type: 'done', status: 200, complete: true }],
])
// 2) complete=false → 继续生成（设备 B 用例）
await run('2 done.complete=false → 继续生成', req(), [[chunk({ choices: [{ delta: { content: '半句' } }] }), { type: 'done', status: 200, complete: false }]])
// 3) 二次图片降级：toast 只一次
await run('3 第一次图片降级（toast）', imgReq(), [[err(400, '{"error":{"message":"image_url is not supported"}}')], [chunk({ choices: [{ delta: { content: '无图1' } }] }), fin(), { type: 'done', status: 200, complete: true }]])
await run('4 第二次图片降级（不该再 toast）', imgReq(), [[err(400, '{"error":{"message":"image_url is not supported"}}')], [chunk({ choices: [{ delta: { content: '无图2' } }] }), fin(), { type: 'done', status: 200, complete: true }]])
// 5) sanitize：角度数量不再被吃掉；HTML 仍剥标签
await run('5 detail 含 < 4096 >', req(), [[err(400, '{"error":{"message":"max output tokens < 4096 > limit"}}')], [{ type: 'done' }]])
await run('6 HTML 413', req(), [[err(413, '<html><head><title>413 Too Large</title></head><body>nginx</body></html>')], [{ type: 'done' }]])
