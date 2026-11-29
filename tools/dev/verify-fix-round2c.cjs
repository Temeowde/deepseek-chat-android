const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
let src = fs.readFileSync(p, 'utf8')

// ── 1. 空流检测：不再因为标题请求而豁免（新会话第一条消息也会被静默吞掉） ──
src = src.replace(
  `  const run = async function* (target: ChatBody): AsyncGenerator<MessageStreamEvent> {
    yield* withCounter(runOnce(target, request, signal), produced)
    if (produced.count === 0 && !request.title) {
      throw new ApiError(
        'protocol',
        '供应商没有返回任何内容（可能不兼容流式接口，或模型被限流），请换一个模型或稍后重试'
      )
    }
  }`,
  `  const run = async function* (target: ChatBody): AsyncGenerator<MessageStreamEvent> {
    const before = produced.count
    yield* withCounter(runOnce(target, request, signal), produced)
    /*
     * 无论是不是首条消息（首条消息会顺带请求会话标题），正文都必须有内容。
     * 标题由 message_delta.title 合成，不会产生 content_block_delta，
     * 所以以前用 !request.title 豁免会让「新会话第一条消息空流」静默通过，界面只剩空白。
     */
    if (produced.count === before) {
      throw new ApiError(
        'protocol',
        '供应商没有返回任何内容（可能不兼容流式接口，或模型被限流），请换一个模型或稍后重试'
      )
    }
  }`
)

// ── 2. 重试保护：已经吐出内容就不再重试，避免回答重复；状态码透传给重试/去图判断 ──
src = src.replace(
  `    const message = error instanceof Error ? error.message : String(error)

    // 模型不认图片：去掉历史/本轮图片再试一次
    if (bodyHasImages(body) && isImageRejection(message)) {
      produced.count = 0
      yield* run(stripImages(body))
      return
    }

    // 限流 / 5xx / 网络抖动：等一秒重试一次
    if (isTransient(message)) {
      produced.count = 0
      await delay(1200, signal)
      yield* run(body)
      return
    }

    throw error`,
  `    const message = error instanceof Error ? error.message : String(error)

    /*
     * 已经吐出正文就不能重试：重试会新建翻译器重新产出一整段回答，
     * store 只会把新块追加在旧块后面，用户看到「第一段 + 完整回答」的重复内容。
     */
    if (produced.count > 0) {
      throw error
    }

    // 模型/接口不认图片：去掉图片再试一次
    if (bodyHasImages(body) && isImageRejection(message)) {
      yield* run(stripImages(body))
      return
    }

    // 限流 / 5xx / 网络抖动：等一秒重试一次
    if (isTransient(message)) {
      await delay(1200, signal)
      yield* run(body)
      return
    }

    throw error`
)

fs.writeFileSync(p, src, 'utf8')
console.log('retry guards:', src.includes('produced.count > 0'), src.includes('produced.count === before'))
