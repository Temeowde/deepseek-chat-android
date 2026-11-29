const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const dst = 'C:/Users/zzzy/Desktop/1122/ds-chat-4.5.15'
fs.mkdirSync(dst, { recursive: true })
fs.copyFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/DeepSeek-Chat-4.5.15.apk', dst + '/DS-Chat-4.5.15.apk')
const hash = execFileSync(
  'powershell',
  ['-NoProfile', '-Command', `(Get-FileHash '${dst}/DS-Chat-4.5.15.apk' -Algorithm SHA256).Hash`],
  { encoding: 'utf8' }
).trim()
console.log('sha256:', hash)

const lines = [
  '',
  '### 2026-11-28 14:0x · 第三方 API 第六轮（4.5.15 / 270）',
  '',
  '- 原生 CustomProvider：SSE 多行 data 累积；done 带 `complete`（未收到 [DONE] 且无 finish_reason → false）；text/html 响应明确报「网页而非接口」；text/plain 分支重写（空响应报错、多行 data、NDJSON、complete）；**本地/局域网允许 http 且允许空 Key**（127.0.0.1/localhost/10./192.168./172.16-31，新增 isPrivateHost）；火山方舟思考参数改 thinking.type。',
  '- 前端 custom/stream.ts：done.complete=false → markIncomplete（stop_reason=max_tokens，出现「继续生成」，不报错不丢上下文）；网关 HTML 错误页剥标签；chunk 非对象防护；去图/参数降级成功各弹一次 toast。',
  '- workbuddy/stream.ts：新增 markIncomplete()；bridge：done 事件类型加 complete。',
  '- 真机验证（verifier-runtime，4.5.15 / 270）：7/7 通过——A 正常流、B complete=false→继续生成按钮、C 空流报错、S HTML 剥标签且重试 2 次、T 去图 toast、U 参数降级 toast、H 真实原生 saveConfig 接受 http://127.0.0.1:11434/v1 且无 Key 返回 ok:true（测后 clear 恢复 {}）。',
  '- 仍未动态验证：原生 HTTPS/SSE 实链路（需真实第三方 Key）。',
  '',
]
fs.appendFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/COORDINATION-lead.md', lines.join('\n'), 'utf8')
console.log('logged')
