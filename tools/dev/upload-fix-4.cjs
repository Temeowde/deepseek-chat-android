const fs = require('node:fs')
const ROOT = 'C:/Users/zzzy/Desktop/1121/ds-merged'

const ap = ROOT + '/web/src/services/attachments.ts'
let a = fs.readFileSync(ap, 'utf8')
a = a.replace(
  "import { isAutoRetryableApiError, classifyApiError, getUploadErrorInfo } from './api/errors.js'",
  "import { isAutoRetryableApiError, isRetryableApiError, classifyApiError, getUploadErrorInfo } from './api/errors.js'"
)
fs.writeFileSync(ap, a, 'utf8')

const sp = ROOT + '/web/src/services/chat/store.ts'
let s = fs.readFileSync(sp, 'utf8')
s = s.replace('    return await db.loadFile(file.id)', '    return (await db.loadFile(file.id)) ?? null')
fs.writeFileSync(sp, s, 'utf8')
console.log('patched')
