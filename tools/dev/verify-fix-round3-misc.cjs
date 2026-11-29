const fs = require('node:fs')

// ══════════ 1. store.ts：历史不可解析附件在循环里直接跳过；filesChanged 比较修正 ══════════
const sp = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/chat/store.ts'
let s = fs.readFileSync(sp, 'utf8')

// 1.1 循环里跳过 unsupported，避免把二进制读成文本
const oldLoop =
  '    for (const file of targets.values()) {\n' +
  '      signal.throwIfAborted()\n' +
  '      if (file.isImage) {'
const newLoop =
  '    for (const file of targets.values()) {\n' +
  '      signal.throwIfAborted()\n' +
  '      if (unsupportedIds.has(file.id)) {\n' +
  '        // 当前通道解析不了的老格式，历史里已经决定跳过，别再当文本整块 decode\n' +
  '        continue\n' +
  '      }\n' +
  '      if (file.isImage) {'
if (!s.includes(oldLoop)) throw new Error('prepareFiles loop not found')
s = s.replace(oldLoop, newLoop)

// 1.2 filesChanged 第一个比较改成和原消息比较
s = s.replace(
  '      const filesChanged = files.length !== keptFiles.length || files.some((file, index) => file !== keptFiles[index])',
  '      const filesChanged =\n        message.files.length !== keptFiles.length || files.some((file, index) => file !== keptFiles[index])'
)

// 1.3 本地解析出正文的历史附件：把 serverId 清掉，避免第三方通道再把它当成「发不了的附件」报跳过
s = s.replace(
  `      const files = keptFiles.map((file) =>
        inline.has(file.id) ? { ...file, serverId: null, inlineImage: inline.get(file.id) } : file
      )`,
  `      const files = keptFiles.map((file) => {
        if (inline.has(file.id)) {
          return { ...file, serverId: null, inlineImage: inline.get(file.id) }
        }
        // 正文已经并进消息的文档（PDF/Word/PPT 本地解析）：附件块不再发送，清掉 serverId
        if (texts.has(file.id)) {
          return { ...file, serverId: null }
        }
        return file
      })`
)

fs.writeFileSync(sp, s, 'utf8')
console.log('store patched:', s.includes('别再当文本整块 decode'), s.includes('texts.has(file.id)'))

// ══════════ 2. Fireworks 预设补 /v1 ══════════
const pp = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/components/settings/providerPresets.ts'
let presets = fs.readFileSync(pp, 'utf8')
if (presets.includes("baseUrl: 'https://api.fireworks.ai/inference'")) {
  presets = presets.replace(
    "baseUrl: 'https://api.fireworks.ai/inference'",
    "baseUrl: 'https://api.fireworks.ai/inference/v1'"
  )
  fs.writeFileSync(pp, presets, 'utf8')
  console.log('fireworks preset fixed')
}

// ══════════ 3. 自定义通道加前端兜底超时：原生事件没送达时不要无限转圈 ══════════
const bp = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/bridge.ts'
let b = fs.readFileSync(bp, 'utf8')
if (!b.includes('CHAT_IDLE_TIMEOUT_MS')) {
  b = b.replace(
    "const sinks = new Map<string, Sink>()",
    [
      '/** 原生事件迟迟不来（WebView 重建/桥丢失）时的前端兜底，避免一直转圈 */',
      'const CHAT_IDLE_TIMEOUT_MS = 300_000',
      '',
      'const sinks = new Map<string, Sink>()',
    ].join('\n')
  )

  b = b.replace(
    `  try {
    api.chat(id, JSON.stringify(body))
  } catch (error) {`,
    `  /* 兜底：超过 5 分钟没有任何事件就报错收尾 */
  const idleTimer = window.setTimeout(() => {
    if (closed) {
      return
    }
    sink.push({ type: 'error', message: '请求超时：迟迟没有收到供应商的数据，请检查网络或 Base URL 后重试' })
    sink.close()
  }, CHAT_IDLE_TIMEOUT_MS)
  // 每个事件到达时都重置计时更准确：这里包一层 push
  const originalPush = sink.push
  sink.push = (event) => {
    window.clearTimeout(idleTimer)
    originalPush(event)
  }

  try {
    api.chat(id, JSON.stringify(body))
  } catch (error) {`
  )

  // 关闭时清掉定时器
  b = b.replace(
    `    closed = true
    sinks.delete(id)
    wake?.()
    wake = null
    try {
      api.cancel?.(id)`,
    `    closed = true
    window.clearTimeout(idleTimer)
    sinks.delete(id)
    wake?.()
    wake = null
    try {
      api.cancel?.(id)`
  )

  fs.writeFileSync(bp, b, 'utf8')
  console.log('bridge idle timeout added')
}
