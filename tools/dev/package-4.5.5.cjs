const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const dst = 'C:/Users/zzzy/Desktop/1122/ds-chat-4.5.5'
fs.mkdirSync(dst, { recursive: true })
fs.copyFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/DeepSeek-Chat-4.5.5.apk', dst + '/DS-Chat-4.5.5.apk')
const hash = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-FileHash '${dst}/DS-Chat-4.5.5.apk' -Algorithm SHA256).Hash`], { encoding: 'utf8' }).trim()
console.log('sha256:', hash)

const lines = [
  '',
  '### 2026-11-27 09:4x · 第三方 API 看不到深度思考过程（修复尝试）',
  '',
  '- 现象：切到 WorkBuddy / 自定义供应商后，深度思考开关打开也看不到思考过程。',
  '- 排查结论：',
  '  1. SSE 解析只认 `delta.reasoning_content`；OpenRouter 及部分网关用 `delta.reasoning`、少数实现用 `delta.thinking`，这些厂商的思考内容被整段丢弃；',
  '  2. 多数 OpenAI 兼容厂商默认关闭思考，需要在请求体里显式打开，而 `openAIBody` 之前完全不带思考参数。',
  '- 修复：',
  '  1. `web/src/services/workbuddy/stream.ts`：思考字段兼容 `reasoning_content` / `reasoning` / `thinking`；',
  '  2. `web/src/services/custom/stream.ts`：开启深度思考时按已知域名补参数——OpenRouter 用 `reasoning.enabled`，DeepSeek/智谱/Moonshot 用 `thinking.type=enabled`，硅基流动/通义/火山用 `enable_thinking`；未知域名不加，避免严格服务端报错。',
  '- 验证：typecheck（两个文件无新增错误）+ rspack 构建通过；没有真实第三方 Key，未端到端验证。',
  '- 版本：`4.5.5 / 259`。',
  '',
]
fs.appendFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/COORDINATION-lead.md', lines.join('\n'), 'utf8')
console.log('logged')
