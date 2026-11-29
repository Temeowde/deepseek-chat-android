const fs = require('node:fs')

// ══════════ 1. 解析更多厂商的「思考」字段名 ══════════
const streamPath = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/workbuddy/stream.ts'
let stream = fs.readFileSync(streamPath, 'utf8')

const oldChunk = [
  "    const reasoning = typeof delta.reasoning_content === 'string' ? delta.reasoning_content : ''",
  "    const content = typeof delta.content === 'string' ? delta.content : ''",
].join('\n')

const newChunk = [
  '    /*',
  '     * 各家 OpenAI 兼容接口的思考字段名不统一：',
  '     * - DeepSeek / 通义 / 硅基流动：reasoning_content',
  '     * - OpenRouter 及部分网关：reasoning',
  '     * - 少数实现：thinking',
  '     * 以前只认 reasoning_content，别的厂商的思考过程就被整段丢掉了。',
  '     */',
  '    const reasoning =',
  "      typeof delta.reasoning_content === 'string' && delta.reasoning_content",
  "        ? delta.reasoning_content",
  "        : typeof delta.reasoning === 'string' && delta.reasoning",
  '          ? delta.reasoning',
  "          : typeof delta.thinking === 'string'",
  '            ? delta.thinking',
  "            : ''",
  "    const content = typeof delta.content === 'string' ? delta.content : ''",
].join('\n')

if (!stream.includes(oldChunk)) throw new Error('chunk parse block not found')
stream = stream.replace(oldChunk, newChunk)

// delta 类型补上 reasoning / thinking
const oldType = [
  '    delta?: {',
  '      content?: string | null',
  '      reasoning_content?: string | null',
  '      tool_calls?: unknown',
  '    }',
].join('\n')

const newType = [
  '    delta?: {',
  '      content?: string | null',
  '      reasoning_content?: string | null',
  '      reasoning?: string | null',
  '      thinking?: string | null',
  '      tool_calls?: unknown',
  '    }',
].join('\n')

if (!stream.includes(oldType)) throw new Error('delta type not found')
stream = stream.replace(oldType, newType)
fs.writeFileSync(streamPath, stream, 'utf8')
console.log('stream parse widened')

// ══════════ 2. 自定义通道：按已知厂商补「开启思考」参数 ══════════
const customPath = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
let custom = fs.readFileSync(customPath, 'utf8')

if (!custom.includes('thinkingBodyExtras')) {
  // 2.1 引入 getCustomConfig
  custom = custom.replace(
    "import { customAvailable, openCustomStream } from './bridge.js'",
    "import { customAvailable, getCustomConfig, openCustomStream } from './bridge.js'"
  )

  // 2.2 在 streamCustom 之前插入辅助函数
  const anchor = 'export async function* streamCustom('
  const helper = [
    '/**',
    ' * 不少 OpenAI 兼容厂商默认不开思考，要在请求体里显式打开，而且各家的字段名都不一样。',
    ' * 这里只对认识的域名追加参数：不认识的域名原样发送，免得严格校验的服务端拒收未知字段。',
    ' */',
    'const thinkingBodyExtras = (baseUrl: string): Record<string, unknown> => {',
    '  let host = \'\'',
    '  try {',
    '    host = new URL(baseUrl).hostname.toLowerCase()',
    '  } catch {',
    "    return {}",
    '  }',
    "  if (host.endsWith('openrouter.ai')) {",
    "    return { reasoning: { enabled: true } }",
    '  }',
  "  if (host.endsWith('deepseek.com') || host.endsWith('bigmodel.cn') || host.endsWith('moonshot.cn') || host.endsWith('moonshot.ai')) {",
    "    return { thinking: { type: 'enabled' } }",
    '  }',
  "  if (host.endsWith('siliconflow.cn') || host.endsWith('siliconflow.com') || host.endsWith('aliyuncs.com') || host.endsWith('volces.com')) {",
    '    return { enable_thinking: true }',
    '  }',
    '  return {}',
    '}',
    '',
    anchor,
  ].join('\n')

  custom = custom.replace(anchor, helper)

  // 2.3 请求体合并参数
  const oldBody = '  const stream = openCustomStream(openAIBody(request))'
  const newBody = [
    '  const baseUrl = getCustomConfig().baseUrl',
    '  const extras = request.thinking ? thinkingBodyExtras(baseUrl) : {}',
    '  const body = { ...openAIBody(request), ...extras }',
    '  const stream = openCustomStream(body)',
  ].join('\n')

  if (!custom.includes(oldBody)) throw new Error('openCustomStream call not found')
  custom = custom.replace(oldBody, newBody)

  fs.writeFileSync(customPath, custom, 'utf8')
  console.log('custom thinking extras added')
}
