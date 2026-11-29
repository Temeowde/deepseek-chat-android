const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/components/chatInput/ChatInput.tsx'
let s = fs.readFileSync(p, 'utf8')

const anchor = `    const draft = getDraft(sessionId)
    if (!prepareDraftMessage(draft, useUploads.getState().tasks)) {
      // 附件还在传/传失败时，以前点发送毫无反应，用户会以为发送坏了
      const tasks = useUploads.getState().tasks
      const pending = draft.attachments.some((item) => {
        const status = tasks[item.id]?.status
        return status !== 'done' && status !== 'inline' && status !== 'inline-text'
      })
      if (pending) {
        showToast(t('uploadNotReadyHint'))
      }
      return
    }`

if (!s.includes(anchor)) throw new Error('send block not found')

const replacement = `    let draft = getDraft(sessionId)
    let tasks = useUploads.getState().tasks
    // 附件已经确定失败时，优先保证「能说话」：自动去掉失败附件，只发文字（会提示一次）
    const failed = draft.attachments.filter((item) => tasks[item.id]?.status === 'error')
    if (failed.length > 0) {
      for (const item of failed) {
        removeDraftAttachment(sessionId, item.id)
      }
      draft = getDraft(sessionId)
      tasks = useUploads.getState().tasks
      showToast(t('attachmentsDroppedToast'))
    }
    if (!prepareDraftMessage(draft, tasks)) {
      // 附件还在传时，以前点发送毫无反应，用户会以为发送坏了
      const pending = draft.attachments.some((item) => {
        const status = tasks[item.id]?.status
        return status !== 'done' && status !== 'inline' && status !== 'inline-text'
      })
      if (pending) {
        showToast(t('uploadNotReadyHint'))
      }
      return
    }`

s = s.replace(anchor, replacement)
fs.writeFileSync(p, s, 'utf8')
console.log('send fallback patched')
