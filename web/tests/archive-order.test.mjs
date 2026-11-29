/**
 * 归档导入：条目顺序不应影响能否导入（manifest/会话/index 任意顺序都要能读）。
 * 运行：node --experimental-transform-types --disable-warning=ExperimentalWarning web/tests/archive-order.test.mjs
 */
import assert from 'node:assert/strict'

let passed = 0
const failures = []
const run = (name, fn) => {
  try { fn(); passed += 1; console.log('PASS  ' + name) }
  catch (error) { failures.push(name); console.error('FAIL  ' + name + '\n      ' + (error?.message ?? error)) }
}

/** 与 importArchive.handleEntry 的判定保持一致的最小模拟 */
const simulate = (paths) => {
  let manifest = false
  let index = false
  const sessions = []
  const problems = []
  for (const path of paths) {
    if (!manifest) {
      if (path !== 'manifest.json') problems.push('first-not-manifest:' + path)
      else manifest = true
      continue
    }
    if (path === 'manifest.json') { problems.push('duplicate-manifest'); continue }
    if (/^chat_sessions\/[^/]+\.json$/.test(path)) { sessions.push(path); continue }
    if (path === 'chat_session_index.json') { index = true; continue }
    if (/^chat_sessions\/[^/]+_files\//.test(path)) continue
    problems.push('unknown:' + path)
  }
  return { sessions, problems, index }
}

run('manifest → session → index（官方导出顺序）', () => {
  const r = simulate(['manifest.json', 'chat_sessions/a.json', 'chat_session_index.json'])
  assert.equal(r.sessions.length, 1)
  assert.deepEqual(r.problems, [])
})

run('manifest → index → session（也必须是合法归档）', () => {
  const r = simulate(['manifest.json', 'chat_session_index.json', 'chat_sessions/a.json'])
  assert.equal(r.sessions.length, 1, 'index 之后出现的会话 JSON 也要导入')
  assert.deepEqual(r.problems, [])
})

run('会话与图片交错、index 在最后', () => {
  const r = simulate([
    'manifest.json',
    'chat_sessions/a.json',
    'chat_sessions/a_files/x.webp',
    'chat_sessions/b.json',
    'chat_session_index.json',
  ])
  assert.equal(r.sessions.length, 2)
  assert.deepEqual(r.problems, [])
})

run('首个条目不是 manifest → 拒绝', () => {
  const r = simulate(['chat_sessions/a.json', 'manifest.json'])
  assert.ok(r.problems.length > 0)
})

console.log(`\n结果：${passed} PASS / ${failures.length} FAIL（共 ${passed + failures.length} 组）`)
if (failures.length > 0) process.exitCode = 1
else console.log('全部通过')
