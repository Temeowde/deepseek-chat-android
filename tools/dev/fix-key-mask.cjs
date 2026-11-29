const fs = require('node:fs')

// ══════════ 1. 自定义供应商：掩码改成圆点、长度不少于 16 个字符 ══════════
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/components/settings/ProviderPanel.tsx'
let src = fs.readFileSync(p, 'utf8')

const oldMask = "{'*'.repeat(Math.min(Math.max(config.keyLength || 12, 8), 12))}"
const newMask = "{'•'.repeat(Math.min(Math.max(config.keyLength || 18, 18), 32))}"

if (!src.includes(oldMask)) throw new Error('custom mask not found')
src = src.replace(oldMask, newMask)
fs.writeFileSync(p, src, 'utf8')
console.log('custom mask:', src.includes("'•'.repeat"))

// ══════════ 2. DeepSeek Key 也统一成圆点，短 Key 也不至于只有几个点 ══════════
const ap = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/components/settings/ApiKeyField.tsx'
let asrc = fs.readFileSync(ap, 'utf8')

const oldMask2 = "<span className={styles.apiKeyMask}>{'*'.repeat(apiKey.length)}</span>"
if (!asrc.includes(oldMask2)) throw new Error('deepseek mask not found')

const newMask2 = "<span className={styles.apiKeyMask}>{'•'.repeat(Math.min(Math.max(apiKey.length, 18), 32))}</span>"
asrc = asrc.replace(oldMask2, newMask2)
fs.writeFileSync(ap, asrc, 'utf8')
console.log('deepseek mask:', asrc.includes('Math.min(Math.max(apiKey.length, 18), 32)'))

// ══════════ 3. 掩码字号/字距，让圆点看起来更有「一串」的感觉 ══════════
const cssPath = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/components/settings/Settings.module.css'
let css = fs.readFileSync(cssPath, 'utf8')
if (!css.includes('/* 已保存 Key 的掩码')) {
  css += `
/* 已保存 Key 的掩码：圆点更醒目，字距拉开一点，一眼看出「确实存了东西」 */
.apiKeyMask {
  letter-spacing: 1.5px;
  line-height: 1;
  color: var(--ds-set-text, #0f0f0f);
}
`
  fs.writeFileSync(cssPath, css, 'utf8')
  console.log('mask css added')
}
