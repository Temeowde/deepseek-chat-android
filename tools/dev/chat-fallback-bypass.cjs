const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/chat/store.ts'
let s = fs.readFileSync(p, 'utf8')

// 1) 兜底时完全绕过 prepareFiles：任何附件准备代码都不再执行，保证一定能走到“发文字”
const anchor = '        const prepared = await prepareFiles(sessionId, activeRequest, controller.signal)'
if (!s.includes(anchor)) throw new Error('prepare call not found')
s = s.replace(
  anchor,
  `        // 丢附件兜底后完全绕过 prepareFiles：不再触碰任何附件逻辑，保证纯文字一定能发出去
        const prepared = droppedAttachments
          ? {
              history: activeRequest.history,
              question: activeRequest.question,
              prefix: activeRequest.prefix,
            }
          : await prepareFiles(sessionId, activeRequest, controller.signal)`
)

// 2) 准备阶段失败时把真实错误打到控制台，方便以后定位（不影响界面）
const catchAnchor = `          if (!droppedAttachments && !needsKeyError) {
            dropAttachments()
            continue
          }`
if (!s.includes(catchAnchor)) throw new Error('fallback branch not found')
s = s.replace(
  catchAnchor,
  `          if (!droppedAttachments && !needsKeyError) {
            // 记录真实原因，方便用户反馈时排查（界面仍按兜底继续发文字）
            console.error('[chat] 附件准备失败，已跳过附件改发纯文字：', error)
            dropAttachments()
            continue
          }`
)

fs.writeFileSync(p, s, 'utf8')
console.log('bypass patch ok')
