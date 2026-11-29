const fs = require('node:fs')
const ROOT = 'C:/Users/zzzy/Desktop/1121/ds-merged'
const results = []

// 1) 撤回 App.tsx 里「流式时跳过备份」（属于备份/App 区域，不在我这边）
{
  const p = ROOT + '/web/src/app/App.tsx'
  let s = fs.readFileSync(p, 'utf8')
  const block = `      /*
       * 正在流式输出/用户在聊天时不做备份：
       * 首次基线是全量打包，主线程压缩 + 过桥会明显抢帧，放到空闲时再跑（下一轮 timer 会补上）。
       */
      if (Object.keys(state.streaming).length > 0) {
        return
      }
`
  if (s.includes(block)) {
    s = s.replace(block, '')
    fs.writeFileSync(p, s, 'utf8')
    results.push('App.tsx 备份 gating 已撤回')
  } else {
    results.push('App.tsx 未找到（可能已被并行改动覆盖）')
  }
}

// 2) 撤回 AssistantMessage 的 usage 金额 memo（消息渲染属于别人的区域）
{
  const p = ROOT + '/web/src/components/messages/AssistantMessage.tsx'
  let s = fs.readFileSync(p, 'utf8')
  const memoBlock = `  // 金额只跟 usage/model/时间有关：缓存住，长会话滚动/重渲时不再每条重算
  const usageCost = useMemo(
    () =>
      message.usage ? estimateUsageCost(message.usage, message.model, message.createdAt) : null,
    [message.usage, message.model, message.createdAt]
  )`
  const inlineBlock = `  const usageCost = message.usage
    ? estimateUsageCost(message.usage, message.model, message.createdAt)
    : null`
  let changed = false
  if (s.includes(memoBlock)) {
    s = s.replace(memoBlock, inlineBlock)
    changed = true
  }
  if (changed && s.includes('useMemo,')) {
    s = s.replace("import { memo, useEffect, useMemo, useState, useSyncExternalStore } from 'react'", "import { memo, useEffect, useState, useSyncExternalStore } from 'react'")
  }
  if (changed) {
    fs.writeFileSync(p, s, 'utf8')
    results.push('AssistantMessage usage memo 已撤回')
  } else {
    results.push('AssistantMessage memo 未找到')
  }
}

// 3) 撤回抽屉行的 content-visibility（抽屉属于别人的区域）
{
  const p = ROOT + '/web/mobile/mobile-history.css'
  let s = fs.readFileSync(p, 'utf8')
  const block = `\n/* 会话多（数百上千条）时抽屉会把所有行常驻 DOM；让浏览器跳过离屏行的布局/绘制。 */
.ds-history .item-ff6fc9 {
  content-visibility: auto;
  contain-intrinsic-size: auto 44px;
}
`
  if (s.includes(block)) {
    s = s.replace(block, '')
    fs.writeFileSync(p, s, 'utf8')
    results.push('抽屉 content-visibility 已撤回')
  } else {
    results.push('抽屉 CSS 未找到')
  }
}

console.log(results.join('\n'))
