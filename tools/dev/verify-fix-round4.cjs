const fs = require('node:fs')

// ═══════════ 1. Java：text/plain 分支补 done，避免永久转圈 ═══════════
const jp = 'C:/Users/zzzy/Desktop/1121/ds-merged/src/java/com/temeowde/dschat/CustomProvider.java'
let j = fs.readFileSync(jp, 'utf8')
const jeol = j.includes('\r\n') ? '\r\n' : '\n'

const oldPlain = [
  '                    if (!emitStreamLines(view, id, whole)) {',
  '                        deliverError(view, id, 200, "该供应商返回了无法识别的内容：" + clip(whole, 800));',
  '                    }',
  '                    return;',
].join(jeol)

const newPlain = [
  '                    if (!emitStreamLines(view, id, whole)) {',
  '                        deliverError(view, id, 200, "该供应商返回了无法识别的内容：" + clip(whole, 800));',
  '                        return;',
  '                    }',
  '                    // 这条分支是整段读取，不走下面的流式收尾，必须在这里补 done，',
  '                    // 否则前端会一直等待（表现为永久转圈）。',
  '                    JSONObject plainDone = new JSONObject();',
  '                    plainDone.put("type", "done");',
  '                    plainDone.put("status", 200);',
  '                    deliver(view, id, plainDone);',
  '                    return;',
].join(jeol)

if (!j.includes(oldPlain)) throw new Error('java plain path not found')
j = j.replace(oldPlain, newPlain)
fs.writeFileSync(jp, j, 'utf8')
console.log('java plain done fixed')

// ═══════════ 2. stream.ts 第四轮：计数器拆分/中断改非致命/重试顺序/状态接线/兜底 ═══════════
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
let src = fs.readFileSync(p, 'utf8')

// 2.1 withCounter 拆成 visible + any（思考也算 any，防止重试后思考重复）
src = src.replace(
  `/** 统计这次请求到底有没有吐出内容 */
const withCounter = async function* (
  events: AsyncGenerator<MessageStreamEvent>,
  counter: { count: number }
): AsyncGenerator<MessageStreamEvent> {
  for await (const event of events) {
    // 只统计可见正文；只有思考块、空白 delta 都不算「有回答」
    if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
      counter.count += 1
    }
    yield event
  }
}`,
  `/** 统计本次请求产出了什么：visible=可见正文，any=可见正文或思考 */
const withCounter = async function* (
  events: AsyncGenerator<MessageStreamEvent>,
  counter: { visible: number; any: number }
): AsyncGenerator<MessageStreamEvent> {
  for await (const event of events) {
    if (event.type === 'content_block_delta') {
      counter.any += 1
      if (event.delta.type === 'text_delta') {
        counter.visible += 1
      }
    }
    yield event
  }
}`
)

// 2.2 删除 sawFinish 硬错误（会把正常回答标成 error，连带整轮上下文丢失），保留原生兜底意义
src = src.replace(
  `      if (payload.type === 'done') {
        if (!translator.sawFinish()) {
          throw new ApiError(
            'interrupted',
            '供应商连接中途断开了，这一轮回答可能不完整，请重试'
          )
        }
        break
      }`,
  `      if (payload.type === 'done') {
        /*
         * 不把「没有 finish_reason」当成错误：部分网关/非流式兜底本来就不下发，
         * 一旦报错，这一轮 user+assistant 会被 getContextRounds 当无效轮次丢掉，上下文逐轮清零，
         * 比「可能截断」严重得多。真正的空流由下面的可见内容检查兜住。
         */
        break
      }`
)

// 2.3 空流检查：visible 为 0 但只有思考时，也明确报错（而不是显示只有思考的回答）
src = src.replace(
  `  /** 记录本次是否真的产出了内容（空流 = 供应商异常） */
  const produced = { count: 0 }`,
  `  /** 记录本次是否真的产出了内容（空流 = 供应商异常） */
  const produced = { visible: 0, any: 0 }`
)

src = src.replace(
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
  }`,
  `  const run = async function* (target: ChatBody): AsyncGenerator<MessageStreamEvent> {
    const beforeVisible = produced.visible
    yield* withCounter(runOnce(target, request, signal), produced)
    /*
     * 无论是不是首条消息（首条消息会顺带请求会话标题），正文都必须有内容。
     * 标题由 message_delta.title 合成，不会产生 content_block_delta，
     * 所以以前用 !request.title 豁免会让「新会话第一条消息空流」静默通过，界面只剩空白。
     */
    if (produced.visible === beforeVisible) {
      if (produced.any > 0) {
        throw new ApiError(
          'protocol',
          '模型只返回了思考过程，没有正文回答，请重试或换一个模型'
        )
      }
      throw new ApiError(
        'protocol',
        '供应商没有返回任何内容（可能不兼容流式接口，或模型被限流），请换一个模型或稍后重试'
      )
    }
  }`
)

// 2.4 catch 块：state 透传给 isTransient / isImageRejection；重试顺序改成 transient → param → image
const catchStart = src.indexOf('  } catch (error) {')
const catchEnd = src.indexOf('    throw error\n  }\n}', catchStart)
if (catchStart < 0 || catchEnd < 0) throw new Error('catch block not found')

const newCatch = [
  '  } catch (error) {',
  '    if (signal.aborted) {',
  '      throw error',
  '    }',
  '    const message = error instanceof Error ? error.message : String(error)',
  '    const status = error instanceof ApiError ? error.status : undefined',
  '',
  '    /*',
  '     * 已经吐出过内容（正文或思考）就不能重试：',
  '     * 重试会新建翻译器重新产出一整段回答，store 会把新块追加在旧块后面，',
  '     * 用户看到「第一段：第二段完整回答」的重复内容，思考也会重复显示。',
  '     */',
  '    if (produced.any > 0) {',
  '      throw error',
  '    }',
  '',
  '    // 1) 限流 / 5xx / 网络抖动：等 1.2s 重试一次',
  '    if (isTransient(message, status)) {',
  '      await delay(1200, signal)',
  '      yield* run(body)',
  '      return',
  '    }',
  '',
  '    // 2) 供应商不接受思考扩展参数：去掉这些字段重试一次',
  '    if (Object.keys(extras).length > 0 && isParamRejection(message)) {',
  '      yield* run(plainBody)',
  '      return',
  '    }',
  '',
  '    // 3) 模型/接口不认图片：去掉图片再试一次',
  '    if (bodyHasImages(body) && isImageRejection(message, status)) {',
  '      yield* run(stripImages(body))',
  '      return',
  '    }',
  '',
  '    throw error',
  '  }',
  '}',
].join('\n')

src = src.slice(0, catchStart) + newCatch + src.slice(catchEnd + '    throw error\n  }\n}'.length)

// 2.5 图片判定补上 DeepSeek 系 classic 文案；yaml 的 status 门保持但放宽 400 无状态也允许
src = src.replace(
  `  return /not\\s+support|unsupported|does\\s+not\\s+support|invalid.{0,20}(content|content[_-]?type|image)|不支持|无法识别/i.test(
    message
  )`,
  `  return /not\\s+support|unsupported|does\\s+not\\s+support|unknown\\s+variant.{0,20}image|expected.{0,12}text|invalid.{0,20}(content|content[_-]?type|image)|image_url.*(not|unsupported|invalid)|不支持|无法识别/i.test(
    message
  )`
)

// 2.6 friendlyError：状态码分支优先于 HTML，HTML 只在没有状态码时兜底
src = src.replace(
  `  // HTML 错误页先判，避免正文里恰好出现 image/context 等词被误翻译
  if (detail.trim().startsWith('<')) {
    return \`供应商返回了网页错误页，通常是网关/防火墙拦截或地址填错：\${detail.slice(0, 120)}\`
  }

  if (code === 401 || code === 403) {`,
  `  // 有真实状态码时先按状态码判断（HTML 网关页也可能带 413/5xx，不应一律说成地址填错）
  if (code === 0 && detail.trim().startsWith('<')) {
    return \`供应商返回了网页错误页，通常是网关/防火墙拦截或地址填错：\${detail.slice(0, 120)}\`
  }

  if (code === 401 || code === 403) {`
)

// 2.7 JSON.parse 结果可能为 null，chunk.error 访问要防护
src = src.replace(
  `      if (chunk.error) {`,
  `      if (chunk && chunk.error) {`
)

fs.writeFileSync(p, src, 'utf8')
console.log('stream round4 applied:', src.includes('produced.any'), src.includes('unknown\\s+variant'))
