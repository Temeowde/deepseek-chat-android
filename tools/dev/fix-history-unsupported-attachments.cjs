const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/chat/store.ts'
let src = fs.readFileSync(p, 'utf8')
const eol = src.includes('\r\n') ? '\r\n' : '\n'

const oldUnsupported = [
  '    // .doc / .ppt / .xls / .xlsx 没有可用的浏览器端解析器，只能走 DeepSeek',
  '    const unsupported = documents.filter((file) => !canParseLocally(file.name))',
  '    if (unsupported.length > 0) {',
  "      const names = unsupported.map((file) => file.name).join('、')",
  '      throw new ApiError(',
  "        'protocol',",
  '        `${names} 目前只能发到 DeepSeek 通道（Excel 和 .doc / .ppt / .xls 老格式暂不支持本地解析），请删除或切换到 DeepSeek`',
  '      )',
  '    }',
].join(eol)

const lines = []
lines.push('    // .doc / .ppt / .xls / .xlsx 没有浏览器端解析器，只能走 DeepSeek。')
lines.push('    // 用户刚发的附件照旧报错；历史会话里的这类附件如果也报错，整个旧会话就永远发不出去，')
lines.push('    // 所以历史里的直接跳过，并在那条消息里留一句说明。')
lines.push('    const unsupported = documents.filter((file) => !canParseLocally(file.name))')
lines.push('    const unsupportedIds = new Set(unsupported.map((file) => file.id))')
lines.push('    const unsupportedInQuestion = request.question.files.some((file) => unsupportedIds.has(file.id))')
lines.push('    if (unsupportedInQuestion) {')
lines.push('      const names = unsupported')
lines.push('        .filter((file) => request.question.files.some((item) => item.id === file.id))')
lines.push('        .map((file) => file.name)')
lines.push("        .join('、')")
lines.push('      throw new ApiError(')
lines.push("        'protocol',")
lines.push('        `${names} 目前只能发到 DeepSeek 通道（Excel 和 .doc / .ppt / .xls 老格式暂不支持本地解析），请删除或切换到 DeepSeek`')
lines.push('      )')
lines.push('    }')
const newUnsupported = lines.join(eol)

if (!src.includes(oldUnsupported)) throw new Error('unsupported block not found')
src = src.replace(oldUnsupported, newUnsupported)

const oldAttach = [
  '    const attach = <T extends Message>(message: T): T => {',
  "      if (message.role !== 'user') {",
  '        return message',
  '      }',
  '      const files = message.files.map((file) =>',
  '        inline.has(file.id) ? { ...file, serverId: null, inlineImage: inline.get(file.id) } : file',
  '      )',
].join(eol)

const attachLines = []
attachLines.push('    const attach = <T extends Message>(message: T): T => {')
attachLines.push("      if (message.role !== 'user') {")
attachLines.push('        return message')
attachLines.push('      }')
attachLines.push('      // 当前通道解析不了的历史附件：直接去掉，避免整条历史会话都发不出去')
attachLines.push('      const skippedNames = message.files')
attachLines.push('        .filter((file) => unsupportedIds.has(file.id))')
attachLines.push('        .map((file) => file.name)')
attachLines.push('      const keptFiles = message.files.filter((file) => !unsupportedIds.has(file.id))')
attachLines.push('      const files = keptFiles.map((file) =>')
attachLines.push('        inline.has(file.id) ? { ...file, serverId: null, inlineImage: inline.get(file.id) } : file')
attachLines.push('      )')
const newAttach = attachLines.join(eol)

if (!src.includes(oldAttach)) throw new Error('attach block not found')
src = src.replace(oldAttach, newAttach)

const oldContent = [
  '      const extra = message.files',
  '        .map((file) => texts.get(file.id))',
  "        .filter((value): value is string => typeof value === 'string')",
  "      const content = extra.length > 0 ? [message.content, ...extra].filter(Boolean).join('\\n\\n') : message.content",
  '      const filesChanged = files.some((file, index) => file !== message.files[index])',
].join(eol)

const contentLines = []
contentLines.push('      const extra = keptFiles')
contentLines.push('        .map((file) => texts.get(file.id))')
contentLines.push("        .filter((value): value is string => typeof value === 'string')")
contentLines.push("      const skipNote = skippedNames.length > 0 ? `[这条历史消息里的 ${skippedNames.join('、')} 在当前通道解析不了，已跳过]` : ''")
contentLines.push("      const content = [message.content, ...extra, skipNote].filter(Boolean).join('\\n\\n')")
contentLines.push('      const filesChanged = files.length !== keptFiles.length || files.some((file, index) => file !== keptFiles[index])')
const newContent = contentLines.join(eol)

if (!src.includes(oldContent)) throw new Error('attach content block not found')
src = src.replace(oldContent, newContent)

fs.writeFileSync(p, src, 'utf8')
console.log('store patched:', src.includes('unsupportedInQuestion'), src.includes('skipNote'))
