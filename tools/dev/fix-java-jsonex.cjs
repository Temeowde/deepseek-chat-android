const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/src/java/com/temeowde/dschat/CustomProvider.java'
let s = fs.readFileSync(p, 'utf8')
const eol = s.includes('\r\n') ? '\r\n' : '\n'

const oldLines = [
  '        JSONObject payload = new JSONObject();',
  '        payload.put("type", "chunk");',
  '        payload.put("data", data);',
  '        deliver(view, id, payload);',
  '        return true;',
].join(eol)

const newLines = [
  '        try {',
  '            JSONObject payload = new JSONObject();',
  '            payload.put("type", "chunk");',
  '            payload.put("data", data);',
  '            deliver(view, id, payload);',
  '            return true;',
  '        } catch (Exception ignored) {',
  '            return false;',
  '        }',
].join(eol)

if (!s.includes(oldLines)) throw new Error('handleStreamLine tail not found')
s = s.replace(oldLines, newLines)
fs.writeFileSync(p, s, 'utf8')
console.log('catch added')
