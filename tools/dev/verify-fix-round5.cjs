const fs = require('node:fs')

// ══════════ 1. stream.ts：状态码不再塞进 ApiError.status（避免 describeReply 套官方文案/充值链接），
//            改用自定义属性传递；重试分支直接读它。
// ══════════
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
let src = fs.readFileSync(p, 'utf8')

// 1.1 错误构造：保留状态到 customStatus，不写 ApiError.status
src = src.replace(
  `        throw new ApiError('protocol', friendlyError(raw, payload.status), payload.status)`,
  `        throw markStatus(new ApiError('protocol', friendlyError(raw, payload.status)), payload.status)`
)

// 1.2 catch 里改读 customStatus
src = src.replace(
  '    const status = error instanceof ApiError ? error.status : undefined',
  '    const status =\n      error instanceof Error ? (error as { customStatus?: number }).customStatus : undefined'
)

// 1.3 新增 markStatus 与图片来源判断收紧 + 顺序调整
if (!src.includes('markStatus')) {
  src = src.replace(
    '/** 供应商拒绝未知参数',
    `/**
 * 把真实 HTTP 状态码挂在错误对象上。
 * 不写进 ApiError.status：那个字段会被 describe.ts 当成官方通道状态，
 * 给第三方错误套上「去 deepseek 平台充值」这类官方文案/链接。
 */
const markStatus = <T extends Error>(error: T, status?: number): T => {
  if (typeof status === 'number' && status > 0) {
    ;(error as unknown as { customStatus?: number }).customStatus = status
  }
  return error
}

/** 供应商拒绝未知参数`
  )
}

// 1.4 图片判定：排除「图片太大 / 拉取失败」并补 URL 形态
src = src.replace(
  `  if (!/image|vision|multimodal|图片|视觉/i.test(message)) {
    return false
  }`,
  `  if (!/image|vision|multimodal|图片|视觉/i.test(message)) {
    return false
  }
  // 图片太大 / 下载失败不是「模型不支持图片」，不能去图重试
  if (/too large|too big|exceed.{0,12}(size|limit)|failed to (fetch|download)|cannot (fetch|download)|url.{0,16}(invalid|failed)/i.test(message)) {
    return false
  }`
)

// 1.5 重试顺序：图片优先于参数（「Invalid parameter: image_url」要走去图而不是去参数）
const catchStart = src.indexOf('  } catch (error) {')
const imageBlockStart = src.indexOf('    // 2) 供应商不接受思考扩展参数：去掉这些字段重试一次', catchStart)
const imageBlockEnd = src.indexOf('    throw error', imageBlockStart)
if (catchStart < 0 || imageBlockStart < 0 || imageBlockEnd < 0) throw new Error('retry blocks not found')

const paramBlock = [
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
].join('\n')

const reordered = [
  '    // 2) 模型/接口不认图片：去掉图片再试一次（要排在参数错误前）',
  '    if (bodyHasImages(body) && isImageRejection(message, status)) {',
  '      yield* run(stripImages(body))',
  '      return',
  '    }',
  '',
  '    // 3) 供应商不接受思考扩展参数：去掉这些字段重试一次',
  '    if (Object.keys(extras).length > 0 && isParamRejection(message)) {',
  '      yield* run(plainBody)',
  '      return',
  '    }',
  '',
].join('\n')

src = src.slice(0, imageBlockStart) + reordered + src.slice(imageBlockEnd)

fs.writeFileSync(p, src, 'utf8')
console.log('stream round5:', src.includes('markStatus'), src.includes('要排在参数错误前'))

// ══════════ 2. Java：读到 [DONE] 立即收尾，避免服务端不关连接时卡 180s ══════════
const jp = 'C:/Users/zzzy/Desktop/1121/ds-merged/src/java/com/temeowde/dschat/CustomProvider.java'
let j = fs.readFileSync(jp, 'utf8')
const jeol = j.includes('\r\n') ? '\r\n' : '\n'

const oldLoop = [
  '                        if (CANCELLED.contains(id)) {',
  '                            break;',
  '                        }',
  '                        handleStreamLine(view, id, line);',
].join(jeol)

const newLoop = [
  '                        if (CANCELLED.contains(id)) {',
  '                            break;',
  '                        }',
  '                        String trimmed = line == null ? "" : line.trim();',
  '                        if ("[DONE]".equals(trimmed)',
  '                                || "data: [DONE]".equals(trimmed)',
  '                                || "data:[DONE]".equals(trimmed)) {',
  '                            break;',
  '                        }',
  '                        handleStreamLine(view, id, line);',
].join(jeol)

if (!j.includes(oldLoop)) throw new Error('java loop not found')
j = j.replace(oldLoop, newLoop)
fs.writeFileSync(jp, j, 'utf8')
console.log('java [DONE] break restored')
