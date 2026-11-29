const fs = require('node:fs')
const ROOT = 'C:/Users/zzzy/Desktop/1121/ds-merged'
const storePath = ROOT + '/web/src/services/chat/store.ts'
let s = fs.readFileSync(storePath, 'utf8')

// 1) import translate
if (!s.includes("import { translate } from '../../i18n/index.js'")) {
  s = s.replace(
    "import { showToast } from '../../components/base/toastState.js'",
    "import { showToast } from '../../components/base/toastState.js'\nimport { translate } from '../../i18n/index.js'"
  )
}

// 2) 在 streamReply 里加“丢附件改发纯文字”的兜底
const anchor = `  let preparedQuestion: UserMessage = request.question
  let lastQuestionHasFiles = (request.question.files?.length ?? 0) > 0`
if (!s.includes(anchor)) throw new Error('anchor for fallback not found')
s = s.replace(
  anchor,
  `  let preparedQuestion: UserMessage = request.question
  let lastQuestionHasFiles = (request.question.files?.length ?? 0) > 0
  /**
   * 附件准备失败不能卡死对话：
   * 用户反馈会话里有历史图片上传失败时，连发纯文字也只显示「上传失败」。这里一旦准备阶段失败，
   * 就把本次请求里的附件全部丢掉、改发纯文字（附件只影响这一轮）；只在真的丢了附件时提示一次。
   */
  let activeRequest = request
  let droppedAttachments = false
  const dropAttachments = () => {
    if (droppedAttachments) {
      return
    }
    droppedAttachments = true
    let skipped = 0
    const stripFiles = <T extends { files?: FileAttachment[]; content: string }>(message: T): T => {
      skipped += message.files?.length ?? 0
      return { ...message, files: [] }
    }
    const history = activeRequest.history.map(stripFiles)
    const question = stripFiles(activeRequest.question)
    if (skipped > 0) {
      question.content = \`\${question.content}\${question.content ? '\\n\\n' : ''}[这条消息里有 \${skipped} 个附件暂时发不出去，已跳过附件，请先按文字正常回复]\`
      showToast(translate('attachmentsDroppedToast'))
    }
    activeRequest = { ...activeRequest, history, question }
  }`
)

// 3) 准备阶段一律改用 activeRequest
s = s.replaceAll('prepareFiles(sessionId, request, controller.signal)', 'prepareFiles(sessionId, activeRequest, controller.signal)')
s = s.replaceAll('reuploadInvalidatedFiles(sessionId, request, error)', 'reuploadInvalidatedFiles(sessionId, activeRequest, error)')
s = s.replaceAll('request.history.some((message) => {', 'activeRequest.history.some((message) => {')
s = s.replace('const questionHasFiles = (request.question.files?.length ?? 0) > 0', 'const questionHasFiles = (activeRequest.question.files?.length ?? 0) > 0')

// 4) 准备阶段失败 → 丢附件重试一次（Key 相关的提示照旧显示，不掩盖真正问题）
const preparingAnchor = `        if (preparing) {
          // 自己抛的 protocol 错误（比如当次附件格式当前通道处理不了）要把原因显示出来，
          // 否则所有准备阶段失败都被统一成「上传失败」，用户不知道该删哪条消息。
          const protocolError = error instanceof ApiError && error.kind === 'protocol'`
if (!s.includes(preparingAnchor)) throw new Error('preparing block not found')
s = s.replace(
  preparingAnchor,
  `        if (preparing) {
          // Key 相关提示要如实显示，不能因为丢附件把真正原因藏掉
          const needsKeyError =
            error instanceof ApiError &&
            error.kind === 'protocol' &&
            error.message.includes('需要 DeepSeek API Key')
          // 其它准备失败（上传失败、读不到原件、历史图片失效…）不能卡死对话：丢掉附件改发纯文字
          if (!droppedAttachments && !needsKeyError) {
            dropAttachments()
            continue
          }
          // 自己抛的 protocol 错误（比如当次附件格式当前通道处理不了）要把原因显示出来，
          // 否则所有准备阶段失败都被统一成「上传失败」，用户不知道该删哪条消息。
          const protocolError = error instanceof ApiError && error.kind === 'protocol'`
)

// 5) 附件失效补传也失败时，同样丢掉附件改发纯文字
const reuploadAnchor = `        if (error instanceof ApiError && error.kind === 'interrupted' && reply.stopReason) {`
if (!s.includes(reuploadAnchor)) throw new Error('reupload anchor not found')
s = s.replace(
  reuploadAnchor,
  `        // 附件失效、补传也失败：丢掉附件改发纯文字，别让整个会话聊不了
        if (!receivedContent && !droppedAttachments && getFileErrorCode(error) !== null) {
          dropAttachments()
          continue
        }
        if (error instanceof ApiError && error.kind === 'interrupted' && reply.stopReason) {`
)

fs.writeFileSync(storePath, s, 'utf8')
console.log('store fallback patched')

// 6) i18n 文案
const addKey = (path, key, value) => {
  let text = fs.readFileSync(path, 'utf8')
  if (text.includes(key + ':')) return
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(eol)
  const index = lines.findIndex((line) => line.trim().startsWith('uploadNotReadyHint:'))
  if (index < 0) throw new Error('i18n anchor missing ' + path)
  lines.splice(index + 1, 0, `  ${key}: ${JSON.stringify(value)},`)
  fs.writeFileSync(path, lines.join(eol), 'utf8')
}
addKey(ROOT + '/web/src/i18n/zh.ts', 'attachmentsDroppedToast', '附件暂时发不出去，已先按纯文字发送')
addKey(ROOT + '/web/src/i18n/en.ts', 'attachmentsDroppedToast', 'Attachments could not be sent — sending text only this time')
console.log('i18n added')
