/**
 * 分支选择默认值：用户没留下选择时默认最长分支；本地选择优先于官方游标。
 * 运行：node --experimental-transform-types --disable-warning=ExperimentalWarning web/tests/branches.test.mjs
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
const { getVisibleMessages, preserveBranchSelections, repairBranchSelections } = await import(
  pathToFileURL(path.join(WEB, 'src/services/chat/branches.ts')).href
)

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

const user = (id, parentId, selectedChildId, createdAt = 0) => ({
  id,
  role: 'user',
  parentId,
  selectedChildId,
  createdAt,
  content: id,
  files: [],
})
const assistant = (id, parentId, selectedChildId, createdAt = 0) => ({
  id,
  role: 'assistant',
  parentId,
  selectedChildId,
  createdAt,
  blocks: [{ type: 'text', text: id }],
})
const session = (messages, rootMessageId) => ({
  id: 's',
  title: 't',
  createdAt: 0,
  updatedAt: 0,
  messages,
  rootMessageId,
})

/*
 * 树：
 *   u1 ─ a1 ─ u2 ─ a3   （最长，4 节点）
 *      └ a2             （短分支，2 节点）
 */
const buildTree = () => [
  user('u1', null, 'a2', 1),
  assistant('a1', 'u1', 'u2', 2),
  assistant('a2', 'u1', null, 3),
  user('u2', 'a1', 'a3', 4),
  assistant('a3', 'u2', null, 5),
]

run('缺失选择时默认最长分支（而不是第一条）', () => {
  const broken = session(buildTree(), 'u1')
  // 清除所有选择，模拟旧数据/没记录
  broken.messages = broken.messages.map((m) => ({ ...m, selectedChildId: undefined }))
  const repaired = repairBranchSelections(broken)
  assert.deepEqual(
    getVisibleMessages(repaired).map((m) => m.id),
    ['u1', 'a1', 'u2', 'a3']
  )
})

run('已有选择保持不变（用户挑的短分支优先）', () => {
  const chosen = session(buildTree(), 'u1') // u1 -> a2 已选
  const repaired = repairBranchSelections(chosen)
  assert.deepEqual(
    getVisibleMessages(repaired).map((m) => m.id),
    ['u1', 'a2']
  )
})

run('没有 rootMessageId 时选最长的根，而不是数组第一个', () => {
  const messages = [
    user('r1', null, 'x1', 1),
    assistant('x1', 'r1', null, 2),
    user('r2', null, 'x2', 3),
    assistant('x2', 'r2', 'x3', 4),
    user('x3', 'x2', 'x4', 5),
    assistant('x4', 'x3', null, 6),
  ]
  const repaired = repairBranchSelections(session(messages, null))
  assert.equal(repaired.rootMessageId, 'r2')
  assert.deepEqual(
    getVisibleMessages(repaired).map((m) => m.id),
    ['r2', 'x2', 'x3', 'x4']
  )
})

run('preserveBranchSelections：本地选择覆盖官方游标', () => {
  const official = session(buildTree(), 'u1') // u1 -> a2（官方选择短分支）
  const preferred = session(
    buildTree().map((m) => (m.id === 'u1' ? { ...m, selectedChildId: 'a1' } : m)),
    'u1'
  )
  const preserved = preserveBranchSelections(official, preferred, buildTree())
  assert.deepEqual(
    getVisibleMessages(preserved).map((m) => m.id),
    ['u1', 'a1', 'u2', 'a3']
  )
})

run('preserveBranchSelections：本地没记录的位置按最长兜底', () => {
  const base = session(buildTree(), 'u1')
  const preferred = session(buildTree(), 'u1')
  // 两边都缺 u2 的选择
  const messages = buildTree().map((m) =>
    m.id === 'u2' ? { ...m, selectedChildId: undefined } : m
  )
  const preserved = preserveBranchSelections(base, preferred, messages)
  assert.equal(preserved.messages.find((m) => m.id === 'u2')?.selectedChildId, 'a3')
})

run('分支成环/父节点缺失时不递归崩溃', () => {
  const broken = [
    user('a', 'b', 'c', 1),
    assistant('b', 'a', null, 2),
    assistant('c', 'a', null, 3),
  ]
  assert.doesNotThrow(() => repairBranchSelections(session(broken, 'a')))
})

console.log(`\n结果：${passed} PASS / ${failures.length} FAIL（共 ${passed + failures.length} 组）`)
if (failures.length > 0) {
  for (const f of failures) {
    console.error(f.name, f.error)
  }
  process.exit(1)
}
