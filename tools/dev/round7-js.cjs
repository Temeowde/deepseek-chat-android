const fs = require('node:fs')

// ═══════ 1. stream.ts：sanitize 只在确实是 HTML 时剥标签；toast 去重 ═══════
const sp = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
let s = fs.readFileSync(sp, 'utf8')

s = s.replace(
  `const sanitizeDetail = (detail: string): string => {
  if (!/[<>]/.test(detail)) {
    return detail
  }`,
  `const sanitizeDetail = (detail: string): string => {
  // 只有看起来真是 HTML（以 < 开头或含闭合标签）才剥，避免把 "max tokens < 4096 >" 这类文案吃掉
  if (!detail.trimStart().startsWith('<') && !detail.includes('</')) {
    return detail
  }`
)

if (!s.includes('imageSkipToastShown')) {
  s = s.replace(
    "import { customAvailable, getCustomConfig, openCustomStream } from './bridge.js'",
    `import { customAvailable, getCustomConfig, openCustomStream } from './bridge.js'

/* 同一页面会话里这两类降级提示只弹一次，避免历史带图时每条消息都弹 */
let imageSkipToastShown = false
let thinkingSkipToastShown = false`
  )
  s = s.replace(
    `      yield* run(stripImages(body))
      // 用户得知道图没发出去，否则会以为模型答错了
      showToast(translate('customImagesSkipped'))
      return`,
    `      yield* run(stripImages(body))
      // 用户得知道图没发出去，否则会以为模型答错了
      if (!imageSkipToastShown) {
        imageSkipToastShown = true
        showToast(translate('customImagesSkipped'))
      }
      return`
  )
  s = s.replace(
    `      yield* run(plainBody)
      showToast(translate('customThinkingParamSkipped'))
      return`,
    `      yield* run(plainBody)
      if (!thinkingSkipToastShown) {
        thinkingSkipToastShown = true
        showToast(translate('customThinkingParamSkipped'))
      }
      return`
  )
}
fs.writeFileSync(sp, s, 'utf8')
console.log('stream round7:', s.includes('imageSkipToastShown'))

// ═══════ 2. ProviderPanel：本地 http 供应商允许不填 Key ═══════
const pp = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/components/settings/ProviderPanel.tsx'
let p = fs.readFileSync(pp, 'utf8')

if (!p.includes('isLocalBaseUrl')) {
  const anchor = 'const CustomProviderField = () => {'
  const helper = [
    '/**',
    ' * 本地/局域网地址（Ollama、LM Studio 等）通常不需要 API Key，也常是 http。',
    ' * 判断规则与原生 isPrivateHost 保持一致：只认 IP 字面量 / localhost / ::1。',
    ' */',
    'const isLocalBaseUrl = (value: string): boolean => {',
    '  try {',
    '    const url = new URL(value)',
    "    if (url.protocol !== 'http:' && url.protocol !== 'https:') {",
    '      return false',
    '    }',
    '    const host = url.hostname.toLowerCase()',
    "    if (host === 'localhost' || host === '::1' || host === '[::1]' || host === '0.0.0.0') {",
    '      return true',
    '    }',
    "    if (!/^\\d{1,3}(\\.\\d{1,3}){3}$/.test(host)) {",
    '      return false',
    '    }',
    "    const parts = host.split('.').map(Number)",
    '    if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {',
    '      return false',
    '    }',
    '    const [a, b] = parts',
    '    return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31)',
    '  } catch {',
    '    return false',
    '  }',
    '}',
    '',
    anchor,
  ].join('\n')
  p = p.replace(anchor, helper)
}

// save()：本地地址视为「无需 Key」
p = p.replace(
  `    const typedKey = apiKey.trim()
    const next = getCustomConfig()
    const hasKey = next.hasKey || typedKey.length > 0`,
  `    const typedKey = apiKey.trim()
    const next = getCustomConfig()
    // 本地/局域网服务本来就没有 Key：不能因为它没有 Key 就当成「没保存成功」
    const local = isLocalBaseUrl(next.baseUrl || baseUrl)
    const hasKey = next.hasKey || typedKey.length > 0 || local`
)
p = p.replace(
  `    setConfig({
      ...next,
      hasKey,
      keyLength: next.keyLength > 0 ? next.keyLength : typedKey.length,
    })`,
  `    setConfig({
      ...next,
      hasKey,
      keyLength: next.keyLength > 0 ? next.keyLength : typedKey.length,
    })`
)

// test()：本地地址没 Key 也允许「获取模型列表」
p = p.replace(
  `    if (!apiKey.trim() && !config.hasKey) {
      setError(t('customNeedKeyFirst'))
      return
    }`,
  `    if (!apiKey.trim() && !config.hasKey && !isLocalBaseUrl(baseUrl)) {
      setError(t('customNeedKeyFirst'))
      return
    }`
)

fs.writeFileSync(pp, p, 'utf8')
console.log('provider panel local support:', p.includes('isLocalBaseUrl'), p.includes('|| local'))
