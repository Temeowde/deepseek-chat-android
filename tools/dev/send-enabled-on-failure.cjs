const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/components/chatInput/ChatInput.tsx'
let s = fs.readFileSync(p, 'utf8')

const old = '  const draftReady = useUploads((state) => prepareDraftMessage(draft, state.tasks) !== null)'
if (!s.includes(old)) throw new Error('draftReady line not found')

const next = `  /**
   * 发送按钮是否可用。
   * 除了「全部附件就绪」，还有一种情况也允许发送：附件已经**确定失败**。
   * 点发送时会自动丢掉这些失败附件，只把文字发出去 —— 优先保证能对话。
   */
  const draftReady = useUploads((state) => {
    if (prepareDraftMessage(draft, state.tasks)) {
      return true
    }
    if (!draft.text.trim()) {
      return false
    }
    return draft.attachments.every((item) => {
      const status = state.tasks[item.id]?.status
      return (
        status === 'error' ||
        status === 'done' ||
        status === 'inline' ||
        status === 'inline-text'
      )
    })
  })`

s = s.replace(old, next)
fs.writeFileSync(p, s, 'utf8')
console.log('draftReady patched')
