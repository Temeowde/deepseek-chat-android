const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/)

const start = lines.findIndex((line) => line.includes('const sanitizeDetail'))
if (start < 0) throw new Error('sanitizeDetail start not found')

const returnIdx = lines.findIndex((line, index) => index > start && line.includes('return text.slice(0, 160)'))
if (returnIdx < 0) throw new Error('return line not found')

const nextComment = lines.findIndex((line, index) => index > returnIdx && line.trim().startsWith('/**'))
if (nextComment < 0) throw new Error('next comment not found')

// 重建：sanitizeDetail 本体到 return 行，然后补 '}' 和空行，再拼上 friendlyError 注释
const body = lines.slice(start, returnIdx + 1)
const rebuilt = [...body, '}', '', ...lines.slice(nextComment)]

fs.writeFileSync(p, rebuilt.join('\n'), 'utf8')
console.log('rebuilt sanitizeDetail block')
