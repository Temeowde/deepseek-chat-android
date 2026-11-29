const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const dst = 'C:/Users/zzzy/Desktop/1122/ds-chat-4.5.6'
fs.mkdirSync(dst + '/screenshots', { recursive: true })
fs.copyFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/.build/v34-usage-open.png', dst + '/screenshots/额度面板-打开动画.png')
fs.copyFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/DeepSeek-Chat-4.5.6.apk', dst + '/DS-Chat-4.5.6.apk')
const hash = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-FileHash '${dst}/DS-Chat-4.5.6.apk' -Algorithm SHA256).Hash`], { encoding: 'utf8' }).trim()
console.log('sha256:', hash)

const lines = [
  '',
  '### 2026-11-27 23:0x · 额度面板缺少打开动画（补上）',
  '',
  '- 文件：`web/src/components/messages/UsageSheet.module.css`',
  '- 改动：遮罩 180ms 淡入；面板 280ms `cubic-bezier(0.32,0.72,0,1)` 从底部滑上来（`usageSheetIn` / `usageOverlayIn`），并加了 `prefers-reduced-motion` 兜底。',
  '- 验证（真机 CDP）：打开「本轮消耗额度」面板，计算样式为 `sheet=usageSheetIn/0.28s overlay=usageOverlayIn/0.18s`，截图 `1122/ds-chat-4.5.6/screenshots/额度面板-打开动画.png`。',
  '- 版本：`4.5.6 / 261`。',
  '',
]
fs.appendFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/COORDINATION-lead.md', lines.join('\n'), 'utf8')
console.log('logged')
