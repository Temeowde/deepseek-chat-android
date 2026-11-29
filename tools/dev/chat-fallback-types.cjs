const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/chat/store.ts'
let s = fs.readFileSync(p, 'utf8')

const oldBlock = `    let skipped = 0
    const stripFiles = <T extends { files?: FileAttachment[]; content: string }>(message: T): T => {
      skipped += message.files?.length ?? 0
      return { ...message, files: [] }
    }
    const history = activeRequest.history.map(stripFiles)
    const question = stripFiles(activeRequest.question)`
if (!s.includes(oldBlock)) throw new Error('helper block not found')

const newBlock = `    let skipped = activeRequest.question.files?.length ?? 0
    const history = activeRequest.history.map((message): Message => {
      if (message.role !== 'user') {
        return message
      }
      skipped += message.files?.length ?? 0
      return { ...message, files: [] }
    })
    const question: UserMessage = { ...activeRequest.question, files: [] }`
s = s.replace(oldBlock, newBlock)
fs.writeFileSync(p, s, 'utf8')
console.log('types fixed')
