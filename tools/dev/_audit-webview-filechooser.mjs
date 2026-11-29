/**
 * 只读审计脚本：模拟 Android System WebView 的 FileChooserParamsImpl
 * （android_webview/AwContentsClient.java）对页面 accept 属性的解析，
 * 以及 AttachmentPicker.candidates() 实际拿到的 Intent 参数。
 *
 * 不联网、不改仓库，仅读取 web/src/services/uploadExts.ts 与本目录下缓存的 AOSP 源。
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')

const uploadExtsSrc = readFileSync(join(root, 'web/src/services/uploadExts.ts'), 'utf8')
const exts = [...uploadExtsSrc.matchAll(/^\s*'([^']+)',\s*$/gm)].map((m) => m[1]).filter((e) => e !== 'mod')
// 上面会把 import 行之类排除；确认数量
const aospSrc = readFileSync(join(here, '_aosp-AwContentsClient.java'), 'utf8')

// 提取 sAcceptTypesMapping 的 tuples（成对字符串）
const tuplesBlock = aospSrc.slice(aospSrc.indexOf('String[] tuples ='), aospSrc.indexOf('};', aospSrc.indexOf('String[] tuples =')))
const tuples = [...tuplesBlock.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1])
const map = new Map()
for (let i = 0; i + 1 < tuples.length; i += 2) map.set(tuples[i], tuples[i + 1])
const mappedValues = new Set(map.values())
console.log('AOSP 映射表条目:', map.size)

const acceptString = exts.map((e) => `.${e}`).join(',')
console.log('页面 accept 字符串长度:', acceptString.length, '字节')
console.log('扩展名数量(单项):', exts.length)

// WebView: getAcceptTypes() => mAcceptTypes.split(",")
const acceptTypes = acceptString.split(',')
console.log('FileChooserParams.getAcceptTypes().length:', acceptTypes.length)

// WebView: getMimeTypesToAccept()
const mimeTypesToAccept = []
for (const t of acceptTypes) {
  if (map.has(t)) mimeTypesToAccept.push(map.get(t))
  else if (mappedValues.has(t)) mimeTypesToAccept.push(t)
}
console.log('EXTRA_MIME_TYPES.length（不去重，WebView 原样）:', mimeTypesToAccept.length)
console.log('其中去重后:', new Set(mimeTypesToAccept).size)
const baseType = mimeTypesToAccept.length && mimeTypesToAccept[0].trim() ? mimeTypesToAccept[0] : '*/*'
console.log('createIntent(): action=', 'android.intent.action.GET_CONTENT', ' type=', baseType, ' EXTRA_ALLOW_MULTIPLE=', true)

console.log('映射出的 MIME 列表(WebView 原样，含重复):')
console.log(mimeTypesToAccept.join(' | '))
console.log('含 application/octet-stream:', mimeTypesToAccept.includes('application/octet-stream'), ' (列表里有 .bin:', exts.includes('bin'), ')')
console.log('含 text/markdown:', mimeTypesToAccept.includes('text/markdown'), ' 含 text/x-python:', mimeTypesToAccept.includes('text/x-python'))

// 未被映射的扩展名 => 选择器里按 MIME 过滤时看不到/不可选
const dropped = exts.filter((e) => !map.has(`.${e}`))
console.log('\n未被 WebView 映射进 EXTRA_MIME_TYPES 的扩展名数量:', dropped.length, '/', exts.length)
console.log('前 40 个:', dropped.slice(0, 40).join(','))
console.log('是否包含常见代码/文本:', ['md', 'py', 'go', 'c', 'h', 'cpp', 'java', 'ts', 'tsx', 'json', 'yaml', 'log', 'csv', 'txt'].map((e) => `${e}:${map.has('.' + e) ? '可见' : '被过滤'}`).join(' '))

// AttachmentPicker.candidates() 的第一个候选
console.log('\n--- AttachmentPicker.candidates() 候选 1（strict，非相册分支）---')
console.log('action = android.intent.action.OPEN_DOCUMENT')
console.log('type =', baseType, '; EXTRA_MIME_TYPES 保留 =', mimeTypesToAccept.length, '项(含重复)')
console.log('EXTRA_ALLOW_MULTIPLE 保留 = true')

// 估算 Intent extra 的字符串体积（Binder 1MB 上限参考）
const extraBytes = mimeTypesToAccept.reduce((n, s) => n + Buffer.byteLength(s) + 8, 0) + Buffer.byteLength(baseType)
console.log('EXTRA_MIME_TYPES 约', (extraBytes / 1024).toFixed(1), 'KB')

// 相册分支
const albumAccept = 'image/*'
const albumTypes = albumAccept.split(',')
const albumMimes = []
for (const t of albumTypes) {
  if (map.has(t)) albumMimes.push(map.get(t))
  else if (mappedValues.has(t)) albumMimes.push(t)
}
console.log('\n--- 相册 input: accept="image/*" ---')
console.log('getAcceptTypes().length =', albumTypes.length, ' album 判定 =', albumTypes.length === 1 && albumTypes[0] === 'image/*')
console.log('createIntent() type =', albumMimes[0], ' EXTRA_MIME_TYPES =', JSON.stringify(albumMimes))
