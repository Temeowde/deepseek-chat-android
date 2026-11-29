const fs = require('node:fs')

const lines = [
  '',
  '### 2026-11-26 21:45 · 自定义供应商 API Key 保存后消失（已修）',
  '',
  '- 文件：`web/src/components/settings/ProviderPanel.tsx`、`web/src/i18n/zh.ts`、`web/src/i18n/en.ts`、`src/java/com/temeowde/dschat/CustomProvider.java`',
  '- 原因：保存成功后立刻回读原生配置，偶尔读到空值，UI 按回读结果清空输入框并当成「没配过」，看起来就是 Key 保存后消失。',
  '- 修复：',
  '  1. 保存后以「保存成功 + 本次填写的 Key」为准（乐观合并 hasKey/keyLength），不再受回读竞态影响；',
  '  2. 真的没存上时保留输入内容，并提示「保存后没有读到 API Key，请重新填一次再保存」；',
  '  3. 原生 `saveConfig`：没有旧配置且 Key 为空时直接报错，不再静默保存空 Key；',
  '  4. 「获取模型列表」前若既没填 Key 也没存过 Key，先提示「请先填写 API Key」。',
  '- 验证（真机 CDP）：填 Key → 获取模型列表 → 保存，`getConfig` 返回 hasKey=true、keyLength=24，掩码行正常显示；测试假 Key 已清理。',
  '- 版本：`4.5.2 / 252`。',
  '',
]

fs.appendFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/COORDINATION-lead.md', lines.join('\n'), 'utf8')
console.log('coordination log appended')
