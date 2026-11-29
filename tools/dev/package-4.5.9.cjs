const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const dst = 'C:/Users/zzzy/Desktop/1122/ds-chat-4.5.9'
fs.mkdirSync(dst, { recursive: true })
fs.copyFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/DeepSeek-Chat-4.5.9.apk', dst + '/DS-Chat-4.5.9.apk')
const hash = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-FileHash '${dst}/DS-Chat-4.5.9.apk' -Algorithm SHA256).Hash`], { encoding: 'utf8' }).trim()
console.log('sha256:', hash)

const lines = [
  '',
  '### 2026-11-28 12:5x · 第三方 API 报错多：全链路兼容性加固',
  '',
  '- 文件：`src/java/com/temeowde/dschat/CustomProvider.java`、`web/src/services/custom/stream.ts`',
  '- 排查到的硬伤与修复：',
  '  1. 以前只认 `HTTP 200`、只认 `text/event-stream`；供应商返回 201 或忽略 `stream:true` 直接回 JSON 时会报「该供应商没有返回流式响应」。现在 2xx 都算成功，JSON 回复会被翻译成一条 chunk 正常显示。',
  '  2. 只解析 `data:` 前缀的行；Ollama 等 NDJSON 供应商（一行一个 JSON）完全没输出。现在无前缀的 JSON 行也按 chunk 处理。',
  '  3. 错误原文（JSON/HTML）直接抛给用户。现在翻译成中文：401/403 Key 无效、402 余额不足、429 限流、404 地址或模型、上下文超长、不支持图片、5xx、连接失败、网关 HTML 页。',
  '  4. 429 / 5xx / 网络抖动没有重试。现在自动等 1.2s 重试一次。',
  '  5. 模型不支持图片时（历史带图常见 400）整轮失败。现在自动去掉图片重试一次。',
  '  6. 供应商返回空流时界面显示空回答。现在明确报「供应商没有返回任何内容」。',
  '  7. 保留上次的思考参数白名单（openrouter / deepseek / 硅基流动 等）。',
  '- 验证：`npm run type`（custom/stream 无错误）、rspack 构建通过、build.ps1 通过、真机安装启动无崩溃（4.5.9 / 264）。真实第三方调用需要用户自己的 Key，未端到端验证。',
  '',
]
fs.appendFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/COORDINATION-lead.md', lines.join('\n'), 'utf8')
console.log('logged')
