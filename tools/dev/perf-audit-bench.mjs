// 临时性能审计脚本（只读分析用，不改仓库源码）
import { createRequire } from 'node:module'
const require = createRequire('C:/Users/zzzy/Desktop/1121/ds-merged/web/package.json')

const now = () => Number(process.hrtime.bigint() / 1000n) / 1000
const bench = (label, times, fn) => {
  fn(); fn()
  const t0 = now()
  for (let i = 0; i < times; i++) fn()
  const per = (now() - t0) / times
  console.log(`${label.padEnd(46)} ${per.toFixed(4)} ms/次`)
}

// 模拟 1491 条消息的长会话（平均 800 字）
const N = 1491
const sessions = []
const messages = []
for (let i = 0; i < N; i++) {
  const id = 'm' + i
  if (i % 2 === 0) {
    messages.push({ id, role: 'user', content: '用户提问 '.repeat(120), createdAt: 1700000000000 + i * 1000, parentId: i ? 'm' + (i - 1) : null, selectedChildId: 'm' + (i + 1), files: [] })
  } else {
    messages.push({ id, role: 'assistant', blocks: [{ type: 'text', text: '回答正文 '.repeat(160) }], createdAt: 1700000000000 + i * 1000, parentId: 'm' + (i - 1), selectedChildId: i + 1 < N ? 'm' + (i + 1) : undefined, files: [], status: 'done' })
  }
}
const session = { id: 's1', rootMessageId: 'm0', messages, title: 't', createdAt: 1, updatedAt: 2 }

const getVisibleMessages = (s) => {
  const byId = new Map(s.messages.map((m) => [m.id, m]))
  const path = []
  let id = s.rootMessageId
  while (id) { const m = byId.get(id); if (!m) break; path.push(m); byId.delete(id); id = m.selectedChildId ?? null }
  return path
}
const buildMessageVersions = (s, previous) => {
  const groups = new Map()
  for (const message of s.messages) {
    const key = s.rootMessageId === undefined ? message.id : (message.parentId ?? null)
    const ids = groups.get(key)
    if (ids) ids.push(message.id); else groups.set(key, [message.id])
  }
  const versions = new Map()
  let unchanged = previous.size === s.messages.length
  for (const ids of groups.values()) {
    const cachedIds = previous.get(ids[0])?.ids
    const stableIds = cachedIds?.length === ids.length && ids.every((id, i) => id === cachedIds[i]) ? cachedIds : ids
    ids.forEach((id, index) => {
      const cached = previous.get(id)
      const version = cached?.ids === stableIds && cached.index === index ? cached : { ids: stableIds, index }
      versions.set(id, version)
      if (version !== cached) unchanged = false
    })
  }
  return unchanged ? previous : versions
}
let prev = buildMessageVersions(session, new Map())
const replaceLastReply = (s) => ({ ...s, messages: s.messages.map((m) => m.id === 'm1490' ? { ...m, blocks: [{ type: 'text', text: 'x' }] } : m) })
bench('updateReply: messages.map 1491 条/帧', 200, () => replaceLastReply(session))
bench('getVisibleMessages: Map+链走 1491 条', 200, () => getVisibleMessages(session))
bench('buildMessageVersions: O(n) 1491 条', 200, () => buildMessageVersions(session, prev))

// 官方去重：内容指纹 = 全量文本 replace + 拼接
const messagePlainText = (m) => m.role === 'user' ? m.content : m.blocks.filter((b) => b.type === 'text').map((b) => b.text).join('')
const messageKey = (m) => { const t = messagePlainText(m).replace(/\s+/g, ''); return t ? m.role + '|' + t : '' }
bench('hasDuplicateMessages: 1491 条全量指纹', 20, () => { const keys = new Set(); for (const m of messages) { const k = messageKey(m); if (k) keys.add(k) } })

// markdown 解析（mdast，与 web/src/services/markdown/parse.ts 同一条解析器）
const { fromMarkdown } = require('mdast-util-from-markdown')
const { gfmFromMarkdown } = require('mdast-util-gfm')
const { gfm } = require('micromark-extension-gfm')
const sample = ('## 标题\n\n这是一段正文，包含 **加粗** 和 `code`，还有链接 [x](https://a.com)。\n\n- 列表 1\n- 列表 2\n\n```js\nconst a = 1\n```\n\n').repeat(26)
console.log(`\nmarkdown 样本 ${(sample.length / 1024).toFixed(1)} KB`)
bench('toMdAst 等价：fromMarkdown gfm 解析', 20, () => fromMarkdown(sample, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }))

// Intl 高峰判断（usageCost.isPeakTime 每次调用）
const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
bench('isPeakTime: formatToParts 一次', 2000, () => fmt.formatToParts(new Date(1700000000000)))
