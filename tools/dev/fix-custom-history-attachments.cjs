const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/workbuddy/stream.ts'
let src = fs.readFileSync(p, 'utf8')
const eol = src.includes('\r\n') ? '\r\n' : '\n'

const start = src.indexOf('const userContent = (')
const end = src.indexOf('const toOpenAIMessages = (')
if (start < 0 || end < 0) throw new Error('userContent block not found')

const block = [
  '/**',
  ' * 把一条用户消息转成 OpenAI 内容：纯文本走字符串，带图片时用 parts 数组。',
  ' * 图片以 base64 data URL 内联；文档附件和「只有服务端 file_id 的历史附件」',
  ' * 在这一通道没有对应表示，以前是直接抛错，结果整个历史会话都发不出去，',
  ' * 现在改成：能内联的文本附件拼进正文，发不了的附件用一行文字说明后跳过。',
  ' */',
  'const userContent = (',
  "  content: Extract<MessageParam, { role: 'user' }>['content']",
  '): string | OpenAIContentPart[] => {',
  "  if (typeof content === 'string') {",
  '    return content',
  '  }',
  '  const parts: OpenAIContentPart[] = []',
  '  const texts: string[] = []',
  '  let hasImage = false',
  '  let skipped = 0',
  '  for (const block of content) {',
  "    if (block.type === 'text') {",
  '      texts.push(block.text)',
  '      continue',
  '    }',
  "    if (block.type === 'image' && block.source.type === 'base64') {",
  '      parts.push({',
  "        type: 'image_url',",
  "        image_url: { url: `data:${block.source.media_type};base64,${block.source.data}` },",
  '      })',
  '      hasImage = true',
  '      continue',
  '    }',
  "    if (block.type === 'document' && block.source.type === 'text') {",
  '      // 文本附件（PDF/Word/PPT 本地解析出来的正文）直接并入正文，OpenAI 格式能收',
  '      texts.push(block.source.data)',
  '      continue',
  '    }',
  '    // 其余（只有 file_id 的历史图片/文档、官方通道专用块）这一通道发不了，跳过并说明',
  '    skipped += 1',
  '  }',
  '  if (skipped > 0) {',
  '    texts.push(`[这条历史消息里有 ${skipped} 个附件在当前通道发不出去，已跳过]`)',
  '  }',
  '  if (!hasImage) {',
  "    return texts.join('\\n')",
  '  }',
  '  // 图片在前、文字在后，和官方客户端的顺序一致',
  "  const merged = [...parts, ...(texts.join('\\n').trim() ? [{ type: 'text' as const, text: texts.join('\\n') }] : [])]",
  '  return merged',
  '}',
  '',
].join(eol)

src = src.slice(0, start) + block + src.slice(end)
fs.writeFileSync(p, src, 'utf8')
console.log('userContent hardened:', src.includes('个附件在当前通道发不出去'), '| throw removed:', !src.includes('文档附件请切换到 DeepSeek 通道'))
