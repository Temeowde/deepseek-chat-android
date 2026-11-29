const fs = require('node:fs')

// ═══════ 1. i18n 文案 ═══════
const addKeys = (path, entries) => {
  let source = fs.readFileSync(path, 'utf8')
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const lines = source.split(eol)
  for (const [key, value] of Object.entries(entries)) {
    if (lines.some((line) => line.trim().startsWith(key + ':'))) continue
    const anchor = lines.findIndex((line) => line.trim().startsWith('customNoModels:'))
    if (anchor < 0) throw new Error('anchor missing in ' + path)
    lines.splice(anchor, 0, `  ${key}: ${JSON.stringify(value)},`)
  }
  fs.writeFileSync(path, lines.join(eol), 'utf8')
}
addKeys('C:/Users/zzzy/Desktop/1121/ds-merged/web/src/i18n/zh.ts', {
  customImagesSkipped: '当前模型不支持图片，已自动跳过历史/本轮图片',
  customThinkingParamSkipped: '这个模型不接受思考开关参数，已按普通模式回答',
})
addKeys('C:/Users/zzzy/Desktop/1121/ds-merged/web/src/i18n/en.ts', {
  customImagesSkipped: 'This model does not accept images; images were skipped',
  customThinkingParamSkipped: 'This model rejects the thinking switch, so it ran without it',
})
console.log('i18n ok')

// ═══════ 2. custom/stream.ts ═══════
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
let src = fs.readFileSync(p, 'utf8')

// 2.1 引入 toast + translate
src = src.replace(
  "import { ApiError } from '../api/client.js'",
  "import { ApiError } from '../api/client.js'\nimport { translate } from '../../i18n/index.js'\nimport { showToast } from '../../components/base/toastState.js'"
)

// 2.2 HTML 清洗
if (!src.includes('sanitizeDetail')) {
  src = src.replace(
    '/** 把原始报错翻译成用户能看懂的一句话。',
    `/** 网关错误页可能是整段 HTML，塞进提示里很难看：剥标签、压空白、截断 */
const sanitizeDetail = (detail: string): string => {
  if (!/[<>]/.test(detail)) {
    return detail
  }
  const text = detail
    .replace(/<script[\\s\\S]*?<\\/script>/gi, ' ')
    .replace(/<style[\\s\\S]*?<\\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\\s+/g, ' ')
    .trim()
  return text.slice(0, 160) || '（供应商返回了网页错误页）'
}

/** 把原始报错翻译成用户能看懂的一句话。`
  )
}

// 2.3 friendlyError 内部 detail 一律先清洗
src = src.replace(
  '  const detail = errorDetail(raw)',
  '  const detail = sanitizeDetail(errorDetail(raw))'
)

// 2.4 done.complete === false → 标记不完整（让「继续生成」可用，而不是静默截断）
src = src.replace(
  `      if (payload.type === 'done') {
        /*
         * 不把「没有 finish_reason」当成错误：部分网关/非流式兜底本来就不下发，
         * 一旦报错，这一轮 user+assistant 会被 getContextRounds 当无效轮次丢掉，上下文逐轮清零，
         * 比「可能截断」严重得多。真正的空流由下面的可见内容检查兜住。
         */
        break
      }`,
  `      if (payload.type === 'done') {
        /*
         * 不把「没有 finish_reason」当成错误：部分网关/非流式兜底本来就不下发，
         * 一旦报错，这一轮 user+assistant 会被 getContextRounds 当无效轮次丢掉，上下文逐轮清零，
         * 比「可能截断」严重得多。真正的空流由下面的可见内容检查兜住。
         *
         * 但原生明确告诉我们「没收到 [DONE] 也没收到 finish_reason 就断开了」时，
         * 把 stop_reason 标成 max_tokens，让「继续生成」按钮出现（不报错、不丢上下文）。
         */
        if (payload.complete === false) {
          translator.markIncomplete()
        }
        break
      }`
  )

// 2.5 data null 防护（translator.push(null) 会崩）
src = src.replace(
  '      if (chunk && chunk.error) {',
  `      if (!chunk || typeof chunk !== 'object') {
        continue
      }
      if (chunk.error) {`
)

// 2.6 去图 / 参数降级后给一次性 toast（不污染回答内容）
src = src.replace(
  `    // 2) 模型/接口不认图片：去掉图片再试一次（要排在参数错误前）
    if (bodyHasImages(body) && isImageRejection(message, status)) {
      yield* run(stripImages(body))
      return
    }

    // 3) 供应商不接受思考扩展参数：去掉这些字段重试一次
    if (Object.keys(extras).length > 0 && isParamRejection(message)) {
      yield* run(plainBody)
      return
    }`,
  `    // 2) 模型/接口不认图片：去掉图片再试一次（要排在参数错误前）
    if (bodyHasImages(body) && isImageRejection(message, status)) {
      yield* run(stripImages(body))
      // 用户得知道图没发出去，否则会以为模型答错了
      showToast(translate('customImagesSkipped'))
      return
    }

    // 3) 供应商不接受思考扩展参数：去掉这些字段重试一次
    if (Object.keys(extras).length > 0 && isParamRejection(message)) {
      yield* run(plainBody)
      showToast(translate('customThinkingParamSkipped'))
      return
    }`
)

fs.writeFileSync(p, src, 'utf8')
console.log('stream round6:', src.includes('sanitizeDetail'), src.includes('markIncomplete'), src.includes('customImagesSkipped'))

// ═══════ 3. bridge 事件类型加 complete ═══════
const bp = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/bridge.ts'
let b = fs.readFileSync(bp, 'utf8')
b = b.replace(
  "  | { type: 'done'; status?: number }",
  "  | { type: 'done'; status?: number; complete?: boolean }"
)
fs.writeFileSync(bp, b, 'utf8')
console.log('bridge type ok')

// ═══════ 4. StreamTranslator.markIncomplete ═══════
const wp = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/workbuddy/stream.ts'
let w = fs.readFileSync(wp, 'utf8')
if (!w.includes('markIncomplete')) {
  w = w.replace(
    '  sawFinish(): boolean {',
    `  /** 流被提前掐断（没有 [DONE] 也没有 finish_reason）：标成 max_tokens，让「继续生成」可用 */
  markIncomplete(): void {
    if (!this.finishReason) {
      this.finishReason = 'length'
    }
  }

  sawFinish(): boolean {`
  )
  fs.writeFileSync(wp, w, 'utf8')
  console.log('markIncomplete added')
}

// ═══════ 5. Ark（火山）思考参数名修正 ═══════
let s2 = fs.readFileSync(p, 'utf8')
s2 = s2.replace(
  "  if (host.endsWith('siliconflow.cn') || host.endsWith('siliconflow.com') || host.endsWith('aliyuncs.com') || host.endsWith('volces.com')) {\n    return { enable_thinking: true }\n  }",
  "  if (host.endsWith('volces.com')) {\n    // 火山方舟用的是 thinking.type（不是 enable_thinking）\n    return { thinking: { type: 'enabled' } }\n  }\n  if (host.endsWith('siliconflow.cn') || host.endsWith('siliconflow.com') || host.endsWith('aliyuncs.com')) {\n    return { enable_thinking: true }\n  }"
)
fs.writeFileSync(p, s2, 'utf8')
console.log('ark thinking param fixed:', s2.includes('火山方舟'))
