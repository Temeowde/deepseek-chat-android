const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/)

const fixed = [
  '/** 网关错误页可能是整段 HTML，塞进提示里很难看：剥标签、压空白、截断 */',
  'const sanitizeDetail = (detail: string): string => {',
  '  if (!/[<>]/.test(detail)) {',
  '    return detail',
  '  }',
  '  const text = detail',
  '    .replace(/<script[\\s\\S]*?<\\/script>/gi, \' \')',
  '    .replace(/<style[\\s\\S]*?<\\/style>/gi, \' \')',
  '    .replace(/<[^>]+>/g, \' \')',
  '    .replace(/\\s+/g, \' \')',
  '    .trim()',
  "  return text.slice(0, 160) || '（供应商返回了网页错误页）'",
  '}',
]

// 定位坏掉的那一段（从注释行到 '}' 行）
const start = lines.findIndex((line) => line.includes('网关错误页可能是整段 HTML'))
if (start < 0) throw new Error('anchor not found')
let end = start
while (end < lines.length && lines[end].trim() !== '}') {
  end += 1
}
if (end >= lines.length) throw new Error('end not found')

lines.splice(start, end - start + 1, ...fixed)
fs.writeFileSync(p, lines.join('\n'), 'utf8')
console.log('sanitizeDetail fixed')
