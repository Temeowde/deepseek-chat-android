const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const ROOT = 'C:/Users/zzzy/Desktop/1121/ds-merged'
const dst = 'C:/Users/zzzy/Desktop/1122/ds-chat-4.6.32'
fs.mkdirSync(dst, { recursive: true })
fs.copyFileSync(ROOT + '/DeepSeek-Chat-4.6.32.apk', dst + '/DS-Chat-4.6.32.apk')
const hash = execFileSync(
  'powershell',
  ['-NoProfile', '-Command', `(Get-FileHash '${dst}/DS-Chat-4.6.32.apk' -Algorithm SHA256).Hash`],
  { encoding: 'utf8' }
).trim()
console.log('sha256:', hash)
console.log('size:', fs.statSync(dst + '/DS-Chat-4.6.32.apk').size)
