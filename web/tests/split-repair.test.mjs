/**
 * 「整理成连续对话」：被拆散的段落要接回主线，重答版本仍保留为分支，一条消息都不能丢。
 * 运行：node --experimental-transform-types --disable-warning=ExperimentalWarning web/tests/split-repair.test.mjs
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
const { getVisibleMessages, repairSplitConversation } = await import(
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

run('时间上被拆散的一段接回主线', () => {
  // 真实形态：a1 底下有两个子节点，一个是主线 u3（09-29），
  // 另一个是被拆散的 u2（09-20 起，5 条），整段时间夹在 a1(2) 和 u3(10) 之间。
  const messages = [
    user('u1', null, 1),
    reply('a1', 'u1', 2),
    user('u3', 'a1', 10),
    reply('a3', 'u3', 11),
    user('u2', 'a1', 5),
    reply('a2', 'u2', 6),
    user('u2b', 'a2', 7),
    reply('a2b', 'u2b', 8),
    user('u2c', 'a2b', 8.5),
  ]
  const session = { id: 's', title: 't', createdAt: 0, updatedAt: 0, messages, rootMessageId: 'u1', activeLeafId: 'a3' }
  assert.deepEqual(getVisibleMessages(session).map((m) => m.id), ['u1', 'a1', 'u3', 'a3'])
  const result = repairSplitConversation(session)
  assert.ok(result.spliced >= 5, '应该接回至少 5 条')
  assert.equal(result.session.messages.length, messages.length, '消息总数不能变')
  const visible = getVisibleMessages(result.session).map((m) => m.id)
  assert.deepEqual(visible, ['u1', 'a1', 'u2', 'a2', 'u2b', 'a2b', 'u2c', 'u3', 'a3'])
})

run('同时间的重答版本不再插进主线', () => {
  // u1 下两个回答 a1/a2 是同一时刻的版本，不该被当成"被拆散的段落"
  const messages = [
    user('u1', null, 1),
    reply('a1', 'u1', 2),
    reply('a2', 'u1', 2),
    user('u2', 'a1', 3),
    reply('a3', 'u2', 4),
  ]
  const session = { id: 's', title: 't', createdAt: 0, updatedAt: 0, messages, rootMessageId: 'u1', activeLeafId: 'a3' }
  const result = repairSplitConversation(session)
  assert.equal(result.spliced, 0, '不应接回任何东西')
  assert.equal(result.session, session, '没有变化时必须返回原对象')
})

run('纯 AI 重答段（没有用户消息）不接回', () => {
  const messages = [
    user('u1', null, 1),
    reply('a1', 'u1', 2),
    reply('a1b', 'u1', 5),
    reply('a1c', 'u1', 6),
    reply('a1d', 'u1', 7),
    reply('a1e', 'u1', 8),
    user('u2', 'a1', 10),
    reply('a2', 'u2', 11),
  ]
  const session = { id: 's', title: 't', createdAt: 0, updatedAt: 0, messages, rootMessageId: 'u1', activeLeafId: 'a2' }
  const result = repairSplitConversation(session)
  assert.equal(result.spliced, 0)
})

run('接回后每个分支仍然可达根，不产生孤儿', () => {
  const messages = [
    user('u1', null, 1),
    reply('a1', 'u1', 2),
    user('u3', 'a1', 10),
    reply('a3', 'u3', 11),
    user('u2', 'u1', 5),
    reply('a2', 'u2', 6),
    user('u2b', 'a2', 7),
    reply('a2b', 'u2b', 8),
    user('u2c', 'a2b', 8.5),
    reply('a4', 'u1', 3),
  ]
  const session = { id: 's', title: 't', createdAt: 0, updatedAt: 0, messages, rootMessageId: 'u1', activeLeafId: 'a3' }
  const result = repairSplitConversation(session)
  const byId = new Map(result.session.messages.map((m) => [m.id, m]))
  for (const message of result.session.messages) {
    let cursor = message
    const seen = new Set()
    while (cursor?.parentId) {
      assert.ok(!seen.has(cursor.id), '出现环: ' + cursor.id)
      seen.add(cursor.id)
      cursor = byId.get(cursor.parentId)
      assert.ok(cursor, '父节点缺失: ' + message.id)
    }
  }
})

console.log(`\n结果：${passed} PASS / ${failures.length} FAIL（共 ${passed + failures.length} 组）`)
if (failures.length > 0) process.exitCode = 1
else console.log('全部通过')
