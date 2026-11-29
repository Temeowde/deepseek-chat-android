const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
let src = fs.readFileSync(p, 'utf8')

// ── 1. bodyHasImages 改为结构化检查，避免正文里出现 image_url 误判 ──
src = src.replace(
  "const bodyHasImages = (body: ChatBody): boolean => JSON.stringify(body).includes('image_url')",
  `const bodyHasImages = (body: ChatBody): boolean =>
  (body.messages as Array<{ content: unknown }>).some(
    (message) =>
      Array.isArray(message.content) &&
      (message.content as Array<{ type?: string }>).some((part) => part?.type === 'image_url')
  )`
)

// ── 2. stripImages：纯图片消息不能变成空 content，改成一行说明文字 ──
src = src.replace(
  `    const texts = kept
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text ?? '')
      .join('\\n')
    return { ...message, content: texts.trim() ? texts : kept }`,
  `    const images = (message.content as Array<{ type?: string }>).filter(
      (part) => part?.type === 'image_url'
    ).length
    const texts = kept
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text ?? '')
      .join('\\n')
      .trim()
    if (!texts && images > 0) {
      // OpenAI 兼容实现普遍拒绝空 content，纯图片消息必须补一句占位说明
      return {
        ...message,
        content: \`[已忽略 \${images} 张图片：当前模型不支持图片]\`,
      }
    }
    return { ...message, content: texts ? texts : kept }`
)

// ── 3. 重试判定：优先用真实状态码；网络关键词补全 ──
src = src.replace(
  `const isTransient = (message: string): boolean =>
  /HTTP\\s*(429|5\\d\\d)/i.test(message) ||
  /timeout|timed out|连接失败|连接超时|failed to connect|network is unreachable/i.test(message)

const isImageRejection = (message: string): boolean =>
  /image|vision|multimodal|图片|视觉/i.test(message) &&
  !/timeout|连接/i.test(message)`,
  `const isTransient = (message: string, status?: number): boolean => {
  if (status === 429 || (typeof status === 'number' && status >= 500 && status < 600)) {
    return true
  }
  return /HTTP\\s*(429|5\\d\\d)/i.test(message) ||
    /timeout|timed out|连接失败|连接超时|failed to connect|network is unreachable|connection (reset|refused|closed)|ssl|handshake/i.test(
      message
    )
}

/** 只把「模型/接口不支持图片」当成需要去图重试；「图片太大/拉取失败」不算 */
const isImageRejection = (message: string, status?: number): boolean => {
  if (status !== undefined && status !== 400 && status !== 415 && status !== 422) {
    return false
  }
  if (!/image|vision|multimodal|图片|视觉/i.test(message)) {
    return false
  }
  return /not\\s+support|unsupported|does\\s+not\\s+support|invalid.{0,20}(content|content[_-]?type|image)|不支持|无法识别/i.test(
    message
  )
}`
)

fs.writeFileSync(p, src, 'utf8')
console.log('helpers hardened:', src.includes('已忽略'), src.includes('isImageRejection = (message: string, status?: number)'))

// ── 4. runOnce：错误事件带上 status；chunk.error 兼容字符串/空值 ──
const startIdx = src.indexOf('      if (payload.type === \'error\') {')
const endIdx = src.indexOf('      for (const out of translator.push(chunk as Parameters<StreamTranslator[\'push\']>[0]))', startIdx)
if (startIdx < 0 || endIdx < 0) throw new Error('runOnce error block not found')

const replacement = [
  "      if (payload.type === 'error') {",
  "        const raw = payload.message?.trim() || '自定义 API 请求失败'",
  '        throw new ApiError(\'protocol\', friendlyError(raw, payload.status))',
  '      }',
  "      if (payload.type === 'done') {",
  '        break',
  '      }',
  '      let chunk: { error?: { message?: string } | string; choices?: unknown; usage?: unknown }',
  '      try {',
  '        chunk = JSON.parse(payload.data) as typeof chunk',
  '      } catch {',
  '        continue',
  '      }',
  '      if (chunk.error) {',
  '        const raw =',
  "          typeof chunk.error === 'string'",
  '            ? chunk.error',
  "            : chunk.error.message?.trim() || '自定义 API 返回了错误'",
  "        throw new ApiError('protocol', friendlyError(raw))",
  '      }',
].join('\n')

src = src.slice(0, startIdx) + replacement + '\n' + src.slice(endIdx)
fs.writeFileSync(p, src, 'utf8')
console.log('runOnce error path updated')
