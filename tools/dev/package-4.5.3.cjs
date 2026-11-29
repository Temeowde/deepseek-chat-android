const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const dst = 'C:/Users/zzzy/Desktop/1122/ds-chat-4.5.3'
fs.mkdirSync(dst + '/screenshots', { recursive: true })
fs.copyFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/.build/v31-mask-custom.png', dst + '/screenshots/Key掩码变长.png')
fs.copyFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/DeepSeek-Chat-4.5.3.apk', dst + '/DS-Chat-4.5.3.apk')

const hash = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-FileHash '${dst}/DS-Chat-4.5.3.apk' -Algorithm SHA256).Hash`], {
  encoding: 'utf8',
}).trim()
console.log(hash)

const lines = [
  '',
  '### 2026-11-26 23:0x · 已保存 Key 的掩码太短（修复）',
  '',
  '- 文件：`web/src/components/settings/ProviderPanel.tsx`、`web/src/components/settings/ApiKeyField.tsx`、`web/src/components/settings/Settings.module.css`',
  '- 原因：自定义供应商的掩码被压到最多 12 个星号、且星号字形小，看起来像「没填」。',
  '- 修复：掩码改成圆点 `•`，长度按真实 Key 长度显示（最少 18、最多 32），字距加大；DeepSeek Key 掩码同款处理。',
  '- 验证（真机）：25 位 Key 显示 25 个圆点，截图在 `1122/ds-chat-4.5.3/screenshots/Key掩码变长.png`。',
  '- 版本：`4.5.3 / 253`。',
  '',
]
fs.appendFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/COORDINATION-lead.md', lines.join('\n'), 'utf8')
console.log('logged')
