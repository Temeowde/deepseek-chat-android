const fs = require('node:fs')

// ═══════ 1. bridge 类型与读取加 local ═══════
const bp = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/bridge.ts'
let b = fs.readFileSync(bp, 'utf8')
b = b.replace(
  '  hasKey: boolean\n  keyLength: number',
  '  hasKey: boolean\n  keyLength: number\n  /** 本地/局域网地址（通常不需要 Key） */\n  local?: boolean'
)
b = b.replace(
  `      hasKey: parsed.hasKey === true,`,
  `      hasKey: parsed.hasKey === true,
      local: parsed.local === true,`
)
fs.writeFileSync(bp, b, 'utf8')
console.log('bridge local field:', b.includes('local?: boolean'))

// ═══════ 2. i18n ═══════
const addKeys = (path, entries) => {
  let source = fs.readFileSync(path, 'utf8')
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  const lines = source.split(eol)
  for (const [key, value] of Object.entries(entries)) {
    if (lines.some((line) => line.trim().startsWith(key + ':'))) continue
    const anchor = lines.findIndex((line) => line.trim().startsWith('customLocalNoKey:'))
    if (anchor >= 0) {
      lines[anchor] = `  ${key}: ${JSON.stringify(value)},`
      continue
    }
    const fallback = lines.findIndex((line) => line.trim().startsWith('customNoModels:'))
    if (fallback < 0) throw new Error('anchor missing')
    lines.splice(fallback, 0, `  ${key}: ${JSON.stringify(value)},`)
  }
  fs.writeFileSync(path, lines.join(eol), 'utf8')
}
addKeys('C:/Users/zzzy/Desktop/1121/ds-merged/web/src/i18n/zh.ts', {
  customLocalNoKey: '本地/局域网服务一般不需要 API Key，可直接保存使用',
})
addKeys('C:/Users/zzzy/Desktop/1121/ds-merged/web/src/i18n/en.ts', {
  customLocalNoKey: 'Local / LAN services usually need no API key — save and use directly',
})
console.log('i18n ok')

// ═══════ 3. ProviderPanel：configured 认 local；本地地址不显示 Key 输入框；isLocalBaseUrl 拒绝歧义写法 ═══════
const pp = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/components/settings/ProviderPanel.tsx'
let p = fs.readFileSync(pp, 'utf8')

p = p.replace(
  `const isLocalBaseUrl = (value: string): boolean => {
  try {
    const url = new URL(value)`,
  `const isLocalBaseUrl = (value: string): boolean => {
  try {
    // 先按原文判断歧义写法：前导零 / 尾点（浏览器会把它们规范化，和原生判定不一致）
    const rawHost = value.trim().replace(/^https?:\\/\\//i, '').split(/[/:?#]/)[0]
    if (rawHost.endsWith('.')) {
      return false
    }
    if (/^\\d+(\\.\\d+){3}$/.test(rawHost) && rawHost.split('.').some((part) => part.length > 1 && part.startsWith('0'))) {
      return false
    }
    const url = new URL(value)`
)

p = p.replace(
  '  const configured = config.hasKey',
  '  // 本地/局域网服务没有 Key 也算配置完成\n  const configured = config.hasKey || config.local === true'
)

// Key 区域：本地地址且无 Key 时显示提示，不显示输入框（避免以为没保存成功）
p = p.replace(
  `                <span>{t('customApiKey')}</span>
                {config.hasKey && !editingKey ? (`,
  `                <span>{t('customApiKey')}</span>
                {config.local === true && !config.hasKey ? (
                  <div className={styles.hint}>{t('customLocalNoKey')}</div>
                ) : config.hasKey && !editingKey ? (`
)

fs.writeFileSync(pp, p, 'utf8')
console.log('provider panel local UI:', p.includes('customLocalNoKey'), p.includes('config.local === true'))
