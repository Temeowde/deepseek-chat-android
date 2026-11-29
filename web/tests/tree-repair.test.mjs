/**
 * 会话树损坏修复：不能因为坏 parent / 环 / 坏 selectedChildId 丢消息。
 * 运行：node --experimental-transform-types --disable-warning=ExperimentalWarning web/tests/tree-repair.test.mjs
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const cwd = process.cwd()
const WEB = existsSync(path.join(cwd, 'src/services/chat/branches.ts'))
  ? cwd
  : existsSync(path.join(cwd, 'web/src/services/chat/branches.ts'))
    ? path.join(cwd, 'web')
    : null
if (!WEB) {
  console.error('找不到 web/src，请在仓库根或 web/ 目录运行')
  process.exit(2)
}
const { repairSessionTree, normalizeSession } = await import(
  pathToFileURL(path.join(WEB, 'src/services/chat/branches.ts')).href
)

const user = (id, parentId, createdAt) => ({ id, role: 'user', content: 'q-' + id, files: [], createdAt, parentId })
const reply = (id, parentId, createdAt) => ({ id, role: 'assistant', blocks: [{ type: 'text', text: 'a-' + id }], status: 'done', createdAt, parentId })

let passed = 0
const failures = []
const run = (name, fn) => {
  try {
    fn()
    passed += 1
    console.log('PASS  ' + name)
  } catch (error) {
    failures.push({ name, error })
    console.error('FAIL  ' + name + '\n      ' + (error?.message ?? error))
  }
}

run('父消息缺失：子消息升级为根，所有消息都保留', () => {
  const session = { id: 's', title: 't', rootMessageId: 'a', messages: [user('a', null, 1), reply('b', 'missing', 2), user('c', 'b', 3)] }
  const fixed = repairSessionTree(session)
  assert.equal(fixed.messages.length, 3)
  assert.equal(fixed.messages.find((m) => m.id === 'b').parentId, 'a')
  assert.ok(fixed.rootMessageId)
  assert.ok(fixed.messages.some((m) => m.id === fixed.rootMessageId))
})

run('parent 成环：切断环，不能死循环，消息一个不少', () => {
  const session = { id: 's', title: 't', rootMessageId: 'a', messages: [user('a', 'b', 1), reply('b', 'a', 2), user('c', 'b', 3)] }
  const fixed = repairSessionTree(session)
  assert.equal(fixed.messages.length, 3)
  // 沿 parent 链必须能在有限步内走到根
  for (const message of fixed.messages) {
    const byId = new Map(fixed.messages.map((m) => [m.id, m]))
    const seen = new Set()
    let cursor = message
    let steps = 0
    while (cursor?.parentId) {
      assert.ok(!seen.has(cursor.id), '仍有环: ' + cursor.id)
      seen.add(cursor.id)
      cursor = byId.get(cursor.parentId)
      steps += 1
      assert.ok(steps <= fixed.messages.length, 'parent 链过长')
    }
  }
})

run('selectedChildId 指向不存在的消息：自动选一个存在的子消息', () => {
  const session = { id: 's', title: 't', rootMessageId: 'a', messages: [user('a', null, 1), reply('b', 'a', 2), reply('b2', 'a', 3)] }
  session.messages[0].selectedChildId = 'missing'
  const fixed = repairSessionTree(session)
  const root = fixed.messages.find((m) => m.id === 'a')
  assert.ok(root.selectedChildId === 'b' || root.selectedChildId === 'b2')
})

run('正常树原样保留选择', () => {
  const session = { id: 's', title: 't', rootMessageId: 'a', messages: [user('a', null, 1), reply('b', 'a', 2), reply('b2', 'a', 3)] }
  session.messages[0].selectedChildId = 'b'
  const fixed = repairSessionTree(session)
  assert.equal(fixed.messages.find((m) => m.id === 'a').selectedChildId, 'b')
  assert.equal(fixed.rootMessageId, 'a')
})

run('normalizeSession 对已有 root 的坏树也走修复', () => {
  const session = { id: 's', title: 't', rootMessageId: 'a', messages: [user('a', null, 1), reply('b', 'missing', 2)] }
  const fixed = normalizeSession(session)
  assert.equal(fixed.messages.find((m) => m.id === 'b').parentId, 'a')
})

run('大量孤儿消息：线性化后可见链覆盖全部消息', () => {
  const messages = []
  for (let i = 0; i < 500; i += 1) {
    messages.push(i === 0 ? user('m0', null, i) : user('m' + i, 'missing', i))
  }
  const session = { id: 's', title: 't', rootMessageId: 'm0', messages }
  const fixed = normalizeSession(session)
  const byId = new Map(fixed.messages.map((m) => [m.id, m]))
  let cur = byId.get(fixed.rootMessageId)
  let count = 0
  while (cur) { count += 1; cur = cur.selectedChildId ? byId.get(cur.selectedChildId) : undefined }
  assert.equal(fixed.messages.length, 500)
  assert.equal(count, 500, '可见链只覆盖了 ' + count + '/500')
})

console.log(`\n结果：${passed} PASS / ${failures.length} FAIL（共 ${passed + failures.length} 组）`)
if (failures.length > 0) process.exitCode = 1
else console.log('全部通过')
