const fs = require('node:fs')
const ROOT = 'C:/Users/zzzy/Desktop/1121/ds-merged'

// ═══════ 1. AssistantMessage：usage 金额按消息缓存，避免每条历史回答每次渲染都重算 ═══════
{
  const p = ROOT + '/web/src/components/messages/AssistantMessage.tsx'
  let s = fs.readFileSync(p, 'utf8')
  const old = `  const usageCost = message.usage
    ? estimateUsageCost(message.usage, message.model, message.createdAt)
    : null`
  if (!s.includes(old)) throw new Error('usageCost block not found')
  s = s.replace(
    old,
    `  // 金额只跟 usage/model/时间有关：缓存住，长会话滚动/重渲时不再每条重算
  const usageCost = useMemo(
    () =>
      message.usage ? estimateUsageCost(message.usage, message.model, message.createdAt) : null,
    [message.usage, message.model, message.createdAt]
  )`
  )
  s = s.replace("import { memo, useEffect, useState, useSyncExternalStore } from 'react'", "import { memo, useEffect, useMemo, useState, useSyncExternalStore } from 'react'")
  fs.writeFileSync(p, s, 'utf8')
  console.log('usageCost memo ok')
}

// ═══════ 2. 自动备份：流式输出/正在聊天时不做全量/增量备份，避免抢主线程 ═══════
{
  const p = ROOT + '/web/src/app/App.tsx'
  let s = fs.readFileSync(p, 'utf8')
  const old = `    const run = () => {
      if (disposed) {
        return
      }
      const state = useChatStore.getState()
      if (!state.ready || state.sessions.length === 0 || !localBackupReady()) {
        return
      }`
  if (!s.includes(old)) throw new Error('backup run block not found')
  s = s.replace(
    old,
    `    const run = () => {
      if (disposed) {
        return
      }
      const state = useChatStore.getState()
      if (!state.ready || state.sessions.length === 0 || !localBackupReady()) {
        return
      }
      /*
       * 正在流式输出/用户在聊天时不做备份：
       * 首次基线是全量打包，主线程压缩 + 过桥会明显抢帧，放到空闲时再跑（下一轮 timer 会补上）。
       */
      if (Object.keys(state.streaming).length > 0) {
        return
      }`
  )
  fs.writeFileSync(p, s, 'utf8')
  console.log('backup gating ok')
}
