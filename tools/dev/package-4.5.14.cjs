const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const dst = 'C:/Users/zzzy/Desktop/1122/ds-chat-4.5.14'
fs.mkdirSync(dst, { recursive: true })
fs.copyFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/DeepSeek-Chat-4.5.14.apk', dst + '/DS-Chat-4.5.14.apk')

const hash = execFileSync(
  'powershell',
  ['-NoProfile', '-Command', `(Get-FileHash '${dst}/DS-Chat-4.5.14.apk' -Algorithm SHA256).Hash`],
  { encoding: 'utf8' }
).trim()
console.log('sha256:', hash)

const lines = [
  '',
  '### 2026-11-28 13:4x · 第三方 API 报错：多代理交叉验证 + 四轮修复（最终 4.5.14 / 269）',
  '',
  '子代理（3 个，独立只读/真机）：',
  '- `auditor-static`：静态审计；Java 单文件 javac 通过；无 P0；指出 status 未接线、5xx HTML 不重试、text/plain 缺 done 等。',
  '- `reviewer-adversarial`：对抗审查（tsx 驱动真实 streamCustom 回放）；列出 P0（status 丢失、重试拼正文）、P1（去图静默、截断静默、空流、非流式兼容、思考参数、本地 http 等）。',
  '- `verifier-runtime`：真机 CDP 假桥验证（不发真实网络）；4.5.9 8 例 → 4.5.10 11 例 → 4.5.12 16 例全过 → 4.5.14 冒烟 6 例全过；每轮恢复 provider/配置/会话。',
  '',
  '修复累积（4.5.9 → 4.5.14）：',
  '1. 原生 CustomProvider：2xx 都算成功；JSON 非流式兜底（message/delta/text、content 数组、usage、finish_reason）；text/plain 或无 Content-Type 的 JSON 兜底并补 done；NDJSON 行；BOM；[DONE] 立即收尾；错误体 1200 字符。',
  '2. custom/stream.ts：错误中文翻译（状态码优先、HTML 兜底、401/402/429/404/413/5xx）；429/5xx/网络重试一次（带 status）；参数被拒去扩展参数重试；图片拒绝去图重试（排除 too large/failed fetch，纯图片补占位文字）；已产出内容不再重试（正文/思考都不重复）；空流报错；只有思考按正常收尾（保留上下文与「继续生成」）；第三方状态码不再写入 ApiError.status，避免 describeReply 套 DeepSeek 官方文案/充值链接。',
  '3. bridge：5 分钟无事件兜底（每次事件重置、超时同时取消原生请求）。',
  '4. store：历史不可解析附件跳过而不是整会话报错；本地解析文档清 serverId；filesChanged 修正。',
  '5. presets：Fireworks 补 /v1。',
  '',
  '已知未解决（下一轮候选）：',
  '- 去图/参数降级成功后没有 UI 提示「图没发出去」；',
  '- 连接被干净掐断时（无 finish_reason）回答截断仍静默（未用 error 避免丢上下文，属取舍）；',
  '- 本地 http 供应商（Ollama/LM Studio）仍被 https+Key 门槛挡住；',
  '- 思考参数仍按域名白名单，个别厂商参数名/模型不支持（已有参数被拒重试兜底）；',
  '- 真机只验证了 JS 侧（假桥），原生 HTTPS/SSE 实链路需要真实第三方 Key 才能端到端验证。',
  '',
  '版本：`4.5.14 / 269`；安装包 `1122/ds-chat-4.5.14/DS-Chat-4.5.14.apk`。',
  '',
]
fs.appendFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/COORDINATION-lead.md', lines.join('\n'), 'utf8')
console.log('logged')
