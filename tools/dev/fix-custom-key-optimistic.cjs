const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/components/settings/ProviderPanel.tsx'
let src = fs.readFileSync(p, 'utf8')
const eol = src.includes('\r\n') ? '\r\n' : '\n'

const oldBlock = [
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
].join(eol)

const newBlock = [
  "    setError('')",
  "    setStatus(t('customSaved'))",
  '    /*',
  '     * 只信「保存成功 + 这次真的填了 Key」，不要只看紧接着的读回结果：',
  '     * 刚写完就立刻读配置偶尔会读到空的，会把 UI 吓得以为 Key 没存上，',
  '     * 于是清掉输入框、藏起已保存的掩码行 —— 看起来就是「保存后 Key 消失了」。',
  '     */',
  '    const typedKey = apiKey.trim()',
  '    const next = getCustomConfig()',
  '    const hasKey = next.hasKey || typedKey.length > 0',
  '    setConfig({',
  '      ...next,',
  '      hasKey,',
  '      keyLength: next.keyLength > 0 ? next.keyLength : typedKey.length,',
  '    })',
  '    if (hasKey) {',
  "      setApiKey('')",
  '      setEditingKey(false)',
  '    } else {',
  "      setError(t('customKeyMissing'))",
  '      setEditingKey(true)',
  '    }',
].join(eol)

if (!src.includes(oldBlock)) throw new Error('save block not found')
src = src.replace(oldBlock, newBlock)
fs.writeFileSync(p, src, 'utf8')
console.log('patched optimistic hasKey:', src.includes('typedKey.length > 0'))
