const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/bridge.ts'
let b = fs.readFileSync(p, 'utf8')

// 兜底定时器：每次事件重置；超时同时取消原生请求；同步异常清理
const oldBlock = `  /* 兜底：超过 5 分钟没有任何事件就报错收尾 */
  const idleTimer = window.setTimeout(() => {
    if (closed) {
      return
    }
    sink.push({ type: 'error', message: '请求超时：迟迟没有收到供应商的数据，请检查网络或 Base URL 后重试' })
    sink.close()
  }, CHAT_IDLE_TIMEOUT_MS)
  // 每个事件到达时都重置计时更准确：这里包一层 push
  const originalPush = sink.push
  sink.push = (event) => {
    window.clearTimeout(idleTimer)
    originalPush(event)
  }`

const newBlock = `  /* 兜底：连续 5 分钟没有任何事件就报错收尾，并顺手取消原生请求 */
  let idleTimer = 0
  const armTimer = () => {
    window.clearTimeout(idleTimer)
    idleTimer = window.setTimeout(() => {
      if (closed) {
        return
      }
      sink.push({
        type: 'error',
        message: '请求超时：迟迟没有收到供应商的数据，请检查网络或 Base URL 后重试',
      })
      try {
        api.cancel?.(id)
      } catch {
        // 忽略
      }
      sink.close()
    }, CHAT_IDLE_TIMEOUT_MS)
  }
  armTimer()
  // 每个事件到达都重新计时（否则长回答会在 5 分钟后被误判超时）
  const originalPush = sink.push
  sink.push = (event) => {
    if (!closed) {
      armTimer()
    }
    originalPush(event)
  }`

if (!b.includes(oldBlock)) throw new Error('bridge timer block not found')
b = b.replace(oldBlock, newBlock)

// 关闭时清理定时器（cancel / sink.close 两条路径都要）
b = b.replace(
  `    closed = true
    window.clearTimeout(idleTimer)
    sinks.delete(id)`,
  `    closed = true
    window.clearTimeout(idleTimer)
    sinks.delete(id)`
)

// sink.close 里补清理（正常结束路径）
b = b.replace(
  `    close: () => {
      closed = true
      sinks.delete(id)
      wake?.()
      wake = null
    },`,
  `    close: () => {
      closed = true
      window.clearTimeout(idleTimer)
      sinks.delete(id)
      wake?.()
      wake = null
    },`
)

// 同步抛异常时清掉定时器
b = b.replace(
  `  } catch (error) {
    sinks.delete(id)
    throw error
  }`,
  `  } catch (error) {
    window.clearTimeout(idleTimer)
    sinks.delete(id)
    throw error
  }`
)

fs.writeFileSync(p, b, 'utf8')
console.log('bridge timer fixed:', b.includes('armTimer'), b.includes('idleTimer'))
