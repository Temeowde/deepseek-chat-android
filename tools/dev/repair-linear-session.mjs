/**
 * 把「被分叉拆散的连续对话」修成一条连续主线。
 *
 * 用途：某些会话在一次刷新/同步后，新消息被挂到了很早的分叉点下面，
 * 变成一条隐藏分支（ony 会话：09-20 ~ 09-27 的 233 条被挂到 09-19 的节点下）。
 * 这个脚本把「时间上确实处在两段可见消息之间」的隐藏段落接回主线，
 * 其余重答版本仍作为可切换的分支保留，一条消息都不删。
 *
 * 用法：
 *   node tools/dev/repair-linear-session.mjs <输入.zip> <输出.zip> [--min-count=5] [--min-user=1]
 *
 * 输出仍是 App 自己的导出格式，直接在 设置 → 数据管理 → 导入 里选它即可。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(join(here, '../../web/package.json'))
const { unzipSync, zipSync } = require('fflate')

const [input, output] = process.argv.slice(2).filter((arg) => !arg.startsWith('--'))
const flag = (name, fallback) => {
  const hit = process.argv.find((arg) => arg.startsWith(`--${name}=`))
  return hit ? Number(hit.split('=')[1]) : fallback
}
const MIN_COUNT = flag('min-count', 5)
const MIN_USER = flag('min-user', 1)
if (!input || !output) {
  console.error('用法: node tools/dev/repair-linear-session.mjs <输入.zip> <输出.zip>')
  process.exit(2)
}

const files = unzipSync(new Uint8Array(readFileSync(input)))
const decoder = new TextDecoder()
const encoder = new TextEncoder()

/** 找到单会话 JSON（本工具一次只修一个会话）。 */
const sessionFile = Object.keys(files).find((name) => name.startsWith('chat_sessions/') && name.endsWith('.json'))
if (!sessionFile) {
  console.error('压缩包里没有 chat_sessions/*.json')
  process.exit(2)
}
const session = JSON.parse(decoder.decode(files[sessionFile]))
const messages = session.messages
const byId = new Map(messages.map((m) => [m.id, m]))
const children = new Map()
for (const message of messages) {
  const key = message.parent_id ?? null
  if (!children.has(key)) children.set(key, [])
  children.get(key).push(message)
}
const timeOf = (m) => Date.parse(m.inserted_at) || 0
const txtOf = (m) =>
  (m.fragments || [])
    .filter((f) => f.type === 'REQUEST' || f.type === 'RESPONSE')
    .map((f) => f.content || '')
    .join('')
    .replace(/\s+/g, ' ')
    .slice(0, 40)

/** 从当前停留位置往上走得到主路径。 */
const visible = []
{
  const seen = new Set()
  let cursor = byId.get(session.current_message_id)
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id)
    visible.push(cursor)
    cursor = cursor.parent_id == null ? null : byId.get(cursor.parent_id)
  }
  visible.reverse()
}
const onPath = new Set(visible.map((m) => m.id))

/** 收集一棵隐藏子树（不含主路径上的节点）。 */
const collectSubtree = (root) => {
  const out = []
  const stack = [root]
  const seen = new Set()
  while (stack.length) {
    const node = stack.pop()
    if (!node || seen.has(node.id) || onPath.has(node.id)) continue
    seen.add(node.id)
    out.push(node)
    for (const child of children.get(node.id) || []) stack.push(child)
  }
  return out
}

/** 子树里挑一条主链：优先「最长、且时间单调」的那条。 */
const bestChainOf = (root) => {
  const memo = new Map()
  const height = (node) => {
    if (memo.has(node.id)) return memo.get(node.id)
    let best = 0
    for (const child of children.get(node.id) || []) {
      if (onPath.has(child.id)) continue
      best = Math.max(best, height(child) + 1)
    }
    memo.set(node.id, best)
    return best
  }
  const chain = []
  const seen = new Set()
  let cursor = root
  while (cursor && !seen.has(cursor.id) && !onPath.has(cursor.id)) {
    seen.add(cursor.id)
    chain.push(cursor)
    const kids = (children.get(cursor.id) || []).filter((kid) => !onPath.has(kid.id))
    kids.sort((a, b) => height(b) - height(a) || timeOf(a) - timeOf(b))
    cursor = kids[0]
  }
  return chain
}

/* 找「时间上落在两段可见消息之间」的隐藏段落：这才是被拆散的连续对话。 */
const splices = new Map() // forkId -> [chain]
const report = []
for (let i = 0; i < visible.length - 1; i += 1) {
  const current = visible[i]
  const next = visible[i + 1]
  const from = timeOf(current)
  const to = timeOf(next)
  if (to <= from) continue
  const hiddenKids = (children.get(current.id) || []).filter((kid) => !onPath.has(kid.id))
  for (const hiddenRoot of hiddenKids) {
    const subtree = collectSubtree(hiddenRoot)
    if (subtree.length === 0) continue
    const times = subtree.map(timeOf)
    const min = Math.min(...times)
    const max = Math.max(...times)
    const userCount = subtree.filter((m) => m.role === 'USER').length
    const fitsInside = min >= from && max <= to
    if (!fitsInside) continue
    if (subtree.length < MIN_COUNT || userCount < MIN_USER) continue
    const chain = bestChainOf(hiddenRoot)
    if (chain.length === 0) continue
    const list = splices.get(current.id) || []
    list.push(chain)
    splices.set(current.id, list)
    report.push({
      fork: current.id,
      forkAt: current.inserted_at,
      gapTo: next.inserted_at,
      segment: `${chain[0].id}..${chain.at(-1).id}`,
      messages: subtree.length,
      users: userCount,
      from: new Date(min).toISOString(),
      to: new Date(max).toISOString(),
      preview: txtOf(chain[0]),
    })
  }
}

/* 组装新的主线顺序：可见路径 + 每个分叉点前插进去的隐藏段落。 */
const order = []
const emitted = new Set()
for (let i = 0; i < visible.length; i += 1) {
  const node = visible[i]
  if (i > 0) {
    for (const chain of splices.get(visible[i - 1].id) || []) {
      for (const item of chain) {
        if (!emitted.has(item.id)) {
          emitted.add(item.id)
          order.push(item)
        }
      }
    }
  }
  if (!emitted.has(node.id)) {
    emitted.add(node.id)
    order.push(node)
  }
}

/* 改写 parent_id：主线串成一条链；其余重答版本保留为可切换分支。 */
const orderIndex = new Map(order.map((m, index) => [m.id, index]))
const rewritten = messages.map((message) => ({ ...message }))
const byNewId = new Map(rewritten.map((m) => [m.id, m]))
for (let i = 0; i < order.length; i += 1) {
  const node = byNewId.get(order[i].id)
  node.parent_id = i === 0 ? null : order[i - 1].id
}
for (const message of rewritten) {
  if (orderIndex.has(message.id)) continue
  /* 不在主线上的消息：挂回原来的父节点（父节点可能也已被接到主线），保证不产生孤儿。 */
  let parent = message.parent_id == null ? null : byNewId.get(message.parent_id)
  if (!parent) {
    let cursor = message.parent_id == null ? null : byId.get(message.parent_id)
    const seen = new Set()
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id)
      if (orderIndex.has(cursor.id)) break
      cursor = cursor.parent_id == null ? null : byId.get(cursor.parent_id)
    }
    parent = cursor && orderIndex.has(cursor.id) ? byNewId.get(cursor.id) : null
  }
  message.parent_id = parent ? parent.id : null
}

/*
 * 归档格式要求「按 id 升序读入时父节点已经出现过」。
 * 接回段落之后，父节点可能比子节点 id 更大，所以必须按「父在前」的顺序重新编号。
 */
const idOrder = []
const visited = new Set()
const childrenOf = new Map()
for (const message of rewritten) {
  const key = message.parent_id ?? null
  if (!childrenOf.has(key)) childrenOf.set(key, [])
  childrenOf.get(key).push(message)
}
const emitTree = (node) => {
  if (!node || visited.has(node.id)) return
  visited.add(node.id)
  idOrder.push(node)
  const kids = (childrenOf.get(node.id) || []).slice()
  /* 主线上的子节点优先，其余分支按时间次序跟随，保证编号稳定 */
  kids.sort((a, b) => {
    const ai = orderIndex.get(a.id)
    const bi = orderIndex.get(b.id)
    if (ai !== undefined && bi !== undefined) return ai - bi
    if (ai !== undefined) return -1
    if (bi !== undefined) return 1
    return timeOf(a) - timeOf(b)
  })
  for (const kid of kids) emitTree(kid)
}
for (const message of rewritten) {
  if (message.parent_id === null) emitTree(message)
}
for (const message of rewritten) emitTree(message)

const idMap = new Map()
idOrder.forEach((message, index) => idMap.set(message.id, index + 1))
for (const message of rewritten) {
  message.id = idMap.get(message.id)
  message.parent_id = message.parent_id == null ? null : idMap.get(message.parent_id)
}
session.messages = rewritten
session.current_message_id = idMap.get(order.at(-1).id)

/* 重新打包：只替换会话 JSON，图片等原件原样保留。 */
files[sessionFile] = encoder.encode(JSON.stringify(session))
writeFileSync(output, zipSync(files, { level: 6 }))

const onPathAfter = new Set()
console.log('=== 修复报告 ===')
console.log('会话:', session.title, '| 消息总数:', messages.length)
console.log('原可见:', visible.length, '→ 修复后主线:', order.length, '（隐藏', messages.length - order.length, '条作为分支保留）')
for (const item of report) {
  console.log(`  接入 ${item.segment} 共 ${item.messages} 条（你发 ${item.users} 条）`)
  console.log(`    分叉点 ${item.fork} @ ${item.forkAt} → 原本直接跳到 ${item.gapTo}`)
  console.log(`    时段 ${item.from} ~ ${item.to}`)
  console.log(`    首句 ${item.preview}`)
}
if (report.length === 0) {
  console.log('  没有找到「时间上被拆散」的连续段落，未接入任何内容。')
}
console.log('输出:', output)
