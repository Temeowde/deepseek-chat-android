const fs = require('node:fs')

// ══════════ 1. StreamTranslator 暴露「是否收到过 finish_reason」 ══════════
const wp = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/workbuddy/stream.ts'
let w = fs.readFileSync(wp, 'utf8')
if (!w.includes('sawFinish()')) {
  const anchor = '  finish(): MessageStreamEvent[] {'
  if (!w.includes(anchor)) throw new Error('finish anchor not found')
  w = w.replace(
    anchor,
    [
      '  /**',
      '   * 是否收到过 finish_reason。',
      '   * OpenAI 兼容接口正常结束一定会给（stop/length/tool_calls）；',
      '   * 没有就给完了通常意味着网关/网络把连接从中间掐断了。',
      '   */',
      '  sawFinish(): boolean {',
      "    return this.finishReason !== ''",
      '  }',
      '',
      anchor,
    ].join('\n')
  )
  fs.writeFileSync(wp, w, 'utf8')
  console.log('sawFinish added')
}

// ══════════ 2. custom/stream.ts：状态码透传、可见正文计数、参数被拒重试、截断检测 ══════════
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
let src = fs.readFileSync(p, 'utf8')

// 2.1 只统计「可见正文」增量，思考块/空 delta 不算
src = src.replace(
  `    if (event.type === 'content_block_delta') {
      counter.count += 1
    }`,
  `    // 只统计可见正文；只有思考块、空白 delta 都不算「有回答」
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      counter.count += 1
    }`
)

// 2.2 错误事件带上 status
src = src.replace(
  "        throw new ApiError('protocol', friendlyError(raw, payload.status))",
  "        throw new ApiError('protocol', friendlyError(raw, payload.status), payload.status)"
)

// 2.3 done 事件：没有 finish_reason 判定为中断
src = src.replace(
  `      if (payload.type === 'done') {
        break
      }`,
  `      if (payload.type === 'done') {
        if (!translator.sawFinish()) {
          throw new ApiError(
            'interrupted',
            '供应商连接中途断开了，这一轮回答可能不完整，请重试'
          )
        }
        break
      }`
)

// 2.4 参数被拒（未知字段/模型不支持该参数）→ 去掉思考扩展参数重试一次
if (!src.includes('isParamRejection')) {
  src = src.replace(
    '/** 统计这次请求到底有没有吐出内容 */',
    `/** 供应商拒绝未知参数（比如某些模型不支持 enable_thinking / thinking） */
const isParamRejection = (message: string): boolean =>
  /unknown (parameter|field)|unrecognized|invalid.{0,12}(parameter|field)|not support.{0,20}(parameter|field)|unsupported.{0,20}(parameter|field)|不支持.{0,8}(参数|字段)/i.test(
    message
  )

/** 统计这次请求到底有没有吐出内容 */`
  )

  // 记录 extras 是否存在，并在 catch 中优先尝试无 extras
  src = src.replace(
    `  const extras = request.thinking ? thinkingBodyExtras(baseUrl) : {}
  const body: ChatBody = { ...openAIBody(request), ...extras }`,
    `  const extras = request.thinking ? thinkingBodyExtras(baseUrl) : {}
  const plainBody: ChatBody = openAIBody(request)
  const body: ChatBody = { ...plainBody, ...extras }`
  )

  src = src.replace(
    `    // 模型/接口不认图片：去掉图片再试一次
    if (bodyHasImages(body) && isImageRejection(message)) {`,
    `    // 供应商不接受思考扩展参数：去掉这些字段重试一次
    if (produced.count === 0 && Object.keys(extras).length > 0 && isParamRejection(message)) {
      yield* run(plainBody)
      return
    }

    // 模型/接口不认图片：去掉图片再试一次
    if (bodyHasImages(body) && isImageRejection(message)) {`
  )
}

fs.writeFileSync(p, src, 'utf8')
console.log('stream.ts round3:', src.includes('isParamRejection'), src.includes('sawFinish'))
