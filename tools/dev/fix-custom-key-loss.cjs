const fs = require('node:fs')

// ══════════ 1. JS：保存后以原生为准，只有确认存上了才清空输入 ══════════
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/components/settings/ProviderPanel.tsx'
let src = fs.readFileSync(p, 'utf8')
const eol = src.includes('\r\n') ? '\r\n' : '\n'

const oldSaveTail = [
  "    setError('')",
  "    setStatus(t('customSaved'))",
  '    setConfig(getCustomConfig())',
  "    setApiKey('')",
  '    setEditingKey(false)',
  '    setKeyConfirmDelete(false)',
  '    return true',
].join(eol)

const newSaveTail = [
  "    setError('')",
  "    setStatus(t('customSaved'))",
  '    const next = getCustomConfig()',
  '    setConfig(next)',
  '    /* 只有原生那边确实存上了 Key 才清空输入，否则保留用户填的内容并提示 */',
  '    if (next.hasKey) {',
  "      setApiKey('')",
  '      setEditingKey(false)',
  '    } else {',
  "      setError(t('customKeyMissing'))",
  '      setEditingKey(true)',
  '    }',
  '    setKeyConfirmDelete(false)',
  '    return true',
].join(eol)

if (!src.includes(oldSaveTail)) throw new Error('save tail not found')
src = src.replace(oldSaveTail, newSaveTail)

// 获取模型列表之前先要有 Key
const oldTestHead = [
  '  const test = async () => {',
  '    if (!baseUrl.trim()) {',
  "      setError(t('customRequired'))",
  '      return',
  '    }',
].join(eol)

const newTestHead = [
  '  const test = async () => {',
  '    if (!baseUrl.trim()) {',
  "      setError(t('customRequired'))",
  '      return',
  '    }',
  '    if (!apiKey.trim() && !config.hasKey) {',
  "      setError(t('customNeedKeyFirst'))",
  '      return',
  '    }',
].join(eol)

if (!src.includes(oldTestHead)) throw new Error('test head not found')
src = src.replace(oldTestHead, newTestHead)

fs.writeFileSync(p, src, 'utf8')
console.log('js patched:', src.includes('customKeyMissing'), src.includes('customNeedKeyFirst'))

// i18n
const add = (path, entries) => {
  let source = fs.readFileSync(path, 'utf8')
  const eol2 = source.includes('\r\n') ? '\r\n' : '\n'
  const lines = source.split(eol2)
  for (const [key, value] of Object.entries(entries)) {
    if (lines.some((line) => line.trim().startsWith(key + ':'))) continue
    const anchor = lines.findIndex((line) => line.trim().startsWith('customSaveFailed:'))
    if (anchor < 0) throw new Error('anchor missing in ' + path)
    lines.splice(anchor, 0, `  ${key}: ${JSON.stringify(value)},`)
  }
  fs.writeFileSync(path, lines.join(eol2), 'utf8')
  console.log(path.split('/').pop(), 'ok')
}

add('C:/Users/zzzy/Desktop/1121/ds-merged/web/src/i18n/zh.ts', {
  customKeyMissing: '保存后没有读到 API Key，请重新填一次再保存',
  customNeedKeyFirst: '请先填写 API Key，再获取模型列表',
})
add('C:/Users/zzzy/Desktop/1121/ds-merged/web/src/i18n/en.ts', {
  customKeyMissing: 'The API key was not stored — please fill it in again and save',
  customNeedKeyFirst: 'Fill in an API key before fetching the model list',
})

// ══════════ 2. 原生：没有旧配置又没填 Key 时直接报错，不要静默存空 Key ══════════
const javaPath = 'C:/Users/zzzy/Desktop/1121/ds-merged/src/java/com/temeowde/dschat/CustomProvider.java'
let java = fs.readFileSync(javaPath, 'utf8')
const javaEol = java.includes('\r\n') ? '\r\n' : '\n'

const oldJava = [
  '            JSONObject existing = getConfig(context);',
  '            if (apiKey.isEmpty() && existing != null) {',
].join(javaEol)

const newJava = [
  '            JSONObject existing = getConfig(context);',
  '            if (apiKey.isEmpty() && existing == null) {',
  '                throw new Exception("请填写 API Key");',
  '            }',
  '            if (apiKey.isEmpty() && existing != null) {',
].join(javaEol)

if (!java.includes(oldJava)) throw new Error('java block not found')
java = java.replace(oldJava, newJava)
fs.writeFileSync(javaPath, java, 'utf8')
console.log('java patched:', java.includes('请填写 API Key'))
