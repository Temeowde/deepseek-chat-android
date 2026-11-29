const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/chat/store.ts'
let s = fs.readFileSync(p, 'utf8')
const oldLine = "import { cancelUpload, describeUploadError, uploadAttachment, useUploads } from '../attachments.js'"
const newLine = "import { StorageReadError, cancelUpload, describeUploadError, uploadAttachment, useUploads } from '../attachments.js'"
if (!s.includes(oldLine)) throw new Error('import line not found')
s = s.replace(oldLine, newLine)
fs.writeFileSync(p, s, 'utf8')
console.log('import fixed')
