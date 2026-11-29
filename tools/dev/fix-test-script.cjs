const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/tools/dev/verify-runtime/vr-draft-fallback-4631.mjs'
const lines = fs.readFileSync(p, 'utf8').split('\n')
const out = []
for (let i = 0; i < lines.length; i += 1) {
  const line = lines[i]
  if (line.includes('body.includes(${js(MARK)})') && line.includes('body.match')) {
    // 删掉这条无效判断 + 下一行注释 + 后面的空 if 结束
    i += 1
    if (lines[i] && lines[i].includes('有用户消息且有后续内容')) i += 1
    continue
  }
  out.push(line)
}
fs.writeFileSync(p, out.join('\n'), 'utf8')
console.log('fixed, lines:', out.length)
