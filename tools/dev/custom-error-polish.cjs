const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
let src = fs.readFileSync(p, 'utf8')

// 1) 404 提示更具体；HTML 错误页单独提示
src = src.replace(
  "  if (status === '404' || /model.*(not found|不存在)|no such model/i.test(lower)) {\n    return `地址或模型名不对（HTTP ${status ?? '404'}）：${detail}`\n  }",
  "  if (status === '404' || /model.*(not found|不存在)|no such model/i.test(lower)) {\n    return `地址或模型名不对（HTTP ${status ?? '404'}）：${detail}。请确认 Base URL 是 OpenAI 兼容地址（一般以 /v1 结尾）且模型名拼写正确`\n  }"
)

src = src.replace(
  "  return detail || raw\n}",
  "  if (detail.trim().startsWith('<')) {\n    return `供应商返回了网页错误页，通常是网关/防火墙拦截或地址填错：${detail.slice(0, 120)}`\n  }\n  return detail || raw\n}"
)

// 2) 空回复检测：真实聊天请求拿到 0 个内容增量就明确报错，而不是显示空回答
if (!src.includes('withCounter')) {
  src = src.replace(
    '/** 跑一次请求（不重试） */',
    `/** 统计这次请求到底有没有吐出内容 */
const withCounter = async function* (
  events: AsyncGenerator<MessageStreamEvent>,
  counter: { count: number }
): AsyncGenerator<MessageStreamEvent> {
  for await (const event of events) {
    if (event.type === 'content_block_delta') {
      counter.count += 1
    }
    yield event
  }
}

/** 跑一次请求（不重试） */`
  )

  src = src.replace(
    `  const body: ChatBody = { ...openAIBody(request), ...extras }

  try {
    yield* runOnce(body, request, signal)
    return
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    const message = error instanceof Error ? error.message : String(error)

    // 模型不认图片：去掉历史/本轮图片再试一次
    if (bodyHasImages(body) && isImageRejection(message)) {
      yield* runOnce(stripImages(body), request, signal)
      return
    }

    // 限流 / 5xx / 网络抖动：等一秒重试一次
    if (isTransient(message)) {
      await delay(1200, signal)
      yield* runOnce(body, request, signal)
      return
    }

    throw error
  }
}`,
    `  const body: ChatBody = { ...openAIBody(request), ...extras }
  /** 记录本次是否真的产出了内容（空流 = 供应商异常） */
  const produced = { count: 0 }

  const run = async function* (target: ChatBody): AsyncGenerator<MessageStreamEvent> {
    yield* withCounter(runOnce(target, request, signal), produced)
    if (produced.count === 0 && !request.title) {
      throw new ApiError(
        'protocol',
        '供应商没有返回任何内容（可能不兼容流式接口，或模型被限流），请换一个模型或稍后重试'
      )
    }
  }

  try {
    yield* run(body)
    return
  } catch (error) {
    if (signal.aborted) {
      throw error
    }
    const message = error instanceof Error ? error.message : String(error)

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

    throw error
  }
}`
  )
}

fs.writeFileSync(p, src, 'utf8')
console.log('stream.ts polished:', src.includes('withCounter'), src.includes('网页错误页'), src.includes('没有返回任何内容'))
