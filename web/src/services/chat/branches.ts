import type { Message, Session } from './types.js'

/*
 * 根消息的 parentId 在本地是 null，而官方同步曾经省略该字段写成 undefined。
 * 分支判断必须把两者都当成「根」，否则官方会话里的根分支（会话第一条提问的多个版本）
 * 切换时找不到父节点，点击分支按钮不会改变任何内容。
 */
const parentKeyOf = (message: Message): string | null => message.parentId ?? null

/*
 * 「用户当前停在哪条消息」的唯一真相。
 *
 * 背景：以前显示路径由 rootMessageId + 每个节点的 selectedChildId 多源合成，
 * 而这两个字段会被官方同步、结构修复、最长分支兜底反复改写。
 * 结果就是刷新/同步后路径被悄悄换掉，用户看到「聊天记录消失了」——
 * 实际消息一条没少，只是显示到了别的分支上。
 *
 * 这里把「显示哪条」独立成 Session.activeLeafId：
 *   可见路径 = activeLeafId 的祖先链（root → leaf）。
 * rootMessageId/selectedChildId 降级为结构信息与旧版兼容缓存。
 */

/** 沿 parentId 上溯得到 root→leaf 的链；遇到缺父/环就停，绝不抛错。 */
export const chainToLeaf = (
  messages: readonly Message[],
  leafId: string | null | undefined
): Message[] => {
  if (!leafId) {
    return []
  }
  const byId = new Map(messages.map((message) => [message.id, message]))
  const chain: Message[] = []
  const seen = new Set<string>()
  let cursor: Message | undefined = byId.get(leafId)
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id)
    chain.push(cursor)
    cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
  }
  return chain.reverse()
}

/** leaf 是否可用：存在，且（有根标记时会话）链首等于 rootMessageId。 */
export const isUsableLeaf = (session: Session, leafId: string | null | undefined): leafId is string => {
  if (!leafId) {
    return false
  }
  if (!session.messages.some((message) => message.id === leafId)) {
    return false
  }
  if (session.rootMessageId === undefined) {
    return true
  }
  const chain = chainToLeaf(session.messages, leafId)
  if (chain.length === 0) {
    return false
  }
  if (session.rootMessageId === null) {
    return true
  }
  return chain[0].id === session.rootMessageId
}

/**
 * 把 leaf 写进会话：同时把沿途 selectedChildId 与 rootMessageId 对齐。
 *
 * 这两件事一起做是刻意的：旧版 APK / 旧读取路径不懂 activeLeafId，
 * 只有 selectedChildId 与 root 同步更新，降级打开时才能看到同一条分支。
 */
export const withActiveLeaf = (
  session: Session,
  leafId: string | null,
  source: NonNullable<Session['activeLeafSource']> = 'user'
): Session => {
  if (leafId === null) {
    return { ...session, activeLeafId: null, activeLeafSource: source }
  }
  const chain = chainToLeaf(session.messages, leafId)
  if (chain.length === 0) {
    return session
  }
  const wanted = new Map<string, string>()
  for (let i = 0; i < chain.length - 1; i += 1) {
    wanted.set(chain[i].id, chain[i + 1].id)
  }
  const previousLeaf = session.activeLeafId
  const history =
    previousLeaf && previousLeaf !== leafId
      ? [previousLeaf, ...(session.activeLeafHistory ?? [])].filter(
          (id, index, all) => all.indexOf(id) === index
        ).slice(0, 5)
      : session.activeLeafHistory
  return {
    ...session,
    rootMessageId: chain[0].id,
    activeLeafId: leafId,
    activeLeafSource: source,
    ...(history ? { activeLeafHistory: history } : {}),
    messages: session.messages.map((message) => {
      const childId = wanted.get(message.id)
      if (childId === undefined) {
        return message
      }
      return message.selectedChildId === childId ? message : { ...message, selectedChildId: childId }
    }),
  }
}

/**
 * 旧数据迁移：没有 activeLeafId 时，用旧版可见链的尾作为 leaf。
 * 只读推导，不修改任何结构；返回 undefined 表示推不出来。
 */
export const legacyLeafId = (legacyVisible: readonly Message[]): string | undefined =>
  legacyVisible.at(-1)?.id

/** 导出/备份用：真正的 leaf（有效才返回），否则退回旧可见尾。 */
export const exportLeafId = (session: Session, legacyVisible: readonly Message[]): string | null => {
  if (isUsableLeaf(session, session.activeLeafId)) {
    return session.activeLeafId
  }
  return legacyVisible.at(-1)?.id ?? null
}

/**
 * 修复损坏的消息树（只改结构，不删任何消息）。
 *
 * 产生原因通常是官方同步/导入合并时按内容去重，把某个父消息去掉了，子消息还指着它；
 * 或者分支操作留下了环 / selectedChildId 指向不存在的子节点。表现：
 * - 会话在列表里有标题，打开却空白或只剩一部分；
 * - 单独导出这条会话报「没有可导出的会话内容（本地数据可能已损坏）」。
 *
 * 修复规则：
 * 1. 父消息缺失 → 该消息升级为根；
 * 2. parent 链成环 → 在环上切断一条，变成根；
 * 3. rootMessageId 不存在 → 取第一个根；
 * 4. selectedChildId 不存在 → 选该节点最新的子消息，保证可见链能走到底。
 * 消息内容、id、时间全部保留。
 */
export const repairSessionTree = (session: Session): Session => {
  const raw = session.messages
  if (!Array.isArray(raw) || raw.length === 0) {
    return session
  }
  /** 真结构损坏（孤儿/环/重号）；「只是没记录选择」不算，不能因此把树拍平 */
  let structurallyBroken = false
  const used = new Set<string>()
  const messages: Message[] = raw.map((message, index) => {
    let id = message.id
    if (!id || used.has(id)) {
      structurallyBroken = true
      id = 'repaired-' + index + '-' + (id || 'message')
    }
    while (used.has(id)) id += '-x'
    used.add(id)
    return id === message.id ? { ...message } : { ...message, id }
  })
  const byId = new Map(messages.map((message) => [message.id, message]))

  // 1) 父节点缺失：先记下来，后面按数组顺序接到上一条，尽量保持时间顺序。
  const orphanIds = new Set<string>()
  for (const message of messages) {
    const parentId = message.parentId ?? null
    if (parentId && !byId.has(parentId)) {
      structurallyBroken = true
      orphanIds.add(message.id)
    }
  }
  let previousId: string | undefined
  for (const message of messages) {
    if (orphanIds.has(message.id)) {
      message.parentId = previousId ?? null
    }
    previousId = message.id
  }

  // 2) 成环检测（迭代、带状态；O(n) 级别）。
  const state = new Map<string, 0 | 1 | 2>()
  for (const message of messages) {
    if (state.get(message.id) === 2) continue
    const path: Message[] = []
    let cursor: Message | undefined = message
    while (cursor) {
      const mark = state.get(cursor.id) ?? 0
      if (mark === 2) break
      if (mark === 1) {
        // cursor 是环的起点：切断它的父边
        structurallyBroken = true
        cursor.parentId = null
        break
      }
      state.set(cursor.id, 1)
      path.push(cursor)
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
    }
    for (const item of path) state.set(item.id, 2)
  }

  // 3) 重建 roots / children / selectedChildId。
  const roots: Message[] = []
  const children = new Map<string, Message[]>()
  for (const message of messages) {
    const parentId = message.parentId ?? null
    if (!parentId) {
      roots.push(message)
      continue
    }
    const list = children.get(parentId)
    if (list) list.push(message)
    else children.set(parentId, [message])
  }
  const depthFrom = (id: string): number => {
    const chain = new Set<string>()
    let node: Message | undefined = byId.get(id)
    let depth = 0
    while (node && !chain.has(node.id)) {
      chain.add(node.id)
      depth += 1
      node = node.selectedChildId ? byId.get(node.selectedChildId) : undefined
    }
    return depth
  }
  let rootMessageId: string | undefined = session.rootMessageId ?? undefined
  if (!rootMessageId || !roots.some((message) => message.id === rootMessageId)) {
    /*
     * 完全没有有效根时必须有兜底：优先「可见链最长」的根，
     * 否则会话只会显示第一条提问（旧数据常见：root 为 null 但有几千条正文）。
     * 这不是给正常会话改根，只在旧根根本不存在时生效。
     */
    let bestRoot = roots[0]
    let bestDepth = bestRoot ? depthFrom(bestRoot.id) : 0
    for (const root of roots) {
      const depth = depthFrom(root.id)
      if (depth > bestDepth) {
        bestRoot = root
        bestDepth = depth
      }
    }
    rootMessageId = bestRoot?.id ?? messages[0]?.id
  }
  for (const message of messages) {
    const kids = children.get(message.id) ?? []
    if (kids.length === 0) {
      if (message.selectedChildId !== undefined) message.selectedChildId = undefined
      continue
    }
    if (message.selectedChildId && kids.some((child) => child.id === message.selectedChildId)) {
      continue
    }
    // 未设置选择时不要在这里写默认值：默认值会被当成「用户选择」落库（棘轮），
    // 显示层自己会按最长分支兜底（见 getVisibleMessages），且不写库。
    if (message.selectedChildId === undefined) {
      continue
    }
    // 指向不存在/非子节点的选择才算损坏，修成最新的一条子消息
    message.selectedChildId = [...kids].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).at(-1)?.id
  }

  /*
   * 根节点本身没有子消息、但另有带后续对话的根（官方会话常见：第一条提问有几十个版本，
   * current_message_id 指到了其中某个只含提问的版本）时，界面只会显示这一条。
   * 此时保留「当前根」没有意义，改选可见链最长的根；版本切换按钮仍然能回到其他根。
   */
  const currentRoot = rootMessageId ? byId.get(rootMessageId) : undefined
  const currentDepth = currentRoot ? depthFrom(currentRoot.id) : 0
  /*
   * 当前根只有一条/几条可见消息、但会话有几千条时，说明选中的只是某个「开头的版本」，
   * 真正的长对话在另一个根下面。选可见链最长的根，别让用户只看到一句。
   * 正常会话（消息不多、或当前链本来就很长）不受影响。
   */
  const rootsLookWrong =
    messages.length > 1000 &&
    roots.length > 1 &&
    currentDepth < 8
  if (messages.length > 1 && (!currentRoot || (children.get(currentRoot.id)?.length ?? 0) === 0 || rootsLookWrong)) {
    let best = roots[0]
    let bestDepth = best ? depthFrom(best.id) : 0
    for (const root of roots) {
      const depth = depthFrom(root.id)
      if (depth > bestDepth) {
        best = root
        bestDepth = depth
      }
    }
    if (best && best.id !== rootMessageId) {
      rootMessageId = best.id
    }
  }

  /*
   * 大分支会话里，当前选中的可能只是一条很短的“版本分支”，几千条正文其实在兄弟分支里。
   * 可见链短得离谱时（< 总消息数的 1%），按「子树最深」重选一条主分支，让用户能看到完整对话；
   * 版本切换按钮仍保留，其他分支不会丢。
   */
  /*
   * 子树深度用「从叶子往父节点累加」的迭代方式算，不能递归：
   * 两万条的消息链递归会直接爆栈（之前会导致打开长会话崩溃/卡死）。
   */
  const treeDepthMap = new Map<string, number>()
  const remainingKids = new Map<string, number>()
  const depthQueue: Message[] = []
  for (const message of messages) {
    treeDepthMap.set(message.id, 1)
    const kidCount = children.get(message.id)?.length ?? 0
    remainingKids.set(message.id, kidCount)
    if (kidCount === 0) depthQueue.push(message)
  }
  while (depthQueue.length > 0) {
    const child = depthQueue.pop()!
    const parent = child.parentId ? byId.get(child.parentId) : undefined
    if (!parent) continue
    const nextDepth = (treeDepthMap.get(child.id) ?? 1) + 1
    if (nextDepth > (treeDepthMap.get(parent.id) ?? 1)) {
      treeDepthMap.set(parent.id, nextDepth)
    }
    const left = (remainingKids.get(parent.id) ?? 0) - 1
    remainingKids.set(parent.id, left)
    if (left === 0) depthQueue.push(parent)
  }
  const treeDepth = (id: string): number => treeDepthMap.get(id) ?? 1
  const pathLengthNow = (start: string): number => {
    const seenIds = new Set<string>()
    let node = byId.get(start)
    let count = 0
    while (node && !seenIds.has(node.id)) {
      seenIds.add(node.id)
      count += 1
      node = node.selectedChildId ? byId.get(node.selectedChildId) : undefined
    }
    return count
  }
  if (messages.length > 1000 && roots.length > 1 && pathLengthNow(rootMessageId ?? messages[0].id) < messages.length * 0.01) {
    let bestRoot = roots[0]
    for (const root of roots) {
      if (treeDepth(root.id) > treeDepth(bestRoot.id)) bestRoot = root
    }
    if (bestRoot) {
      rootMessageId = bestRoot.id
      // 沿最深子树把 selectedChildId 串起来
      let node = byId.get(bestRoot.id)
      while (node) {
        const kids = (children.get(node.id) ?? []).slice().sort((a, b) => treeDepth(b.id) - treeDepth(a.id))
        const next = kids[0]
        if (!next) {
          node.selectedChildId = undefined
          break
        }
        if (node.selectedChildId !== next.id) {
          node.selectedChildId = next.id
        }
        node = next
      }
    }
  }

  // 4) 可见链短到只剩一两条、但会话里有几千条 → 说明树已被拆散；
  //    直接按时间拉成一条线性链，保证内容看得到（不删消息）。
  //    正常有分支的会话可见链可能也短，但没有 broken 标记，不会走到这里。
  const path: Message[] = []
  const seen = new Set<string>()
  let cursor: Message | undefined = rootMessageId ? byId.get(rootMessageId) : undefined
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id)
    path.push(cursor)
    cursor = cursor.selectedChildId ? byId.get(cursor.selectedChildId) : undefined
  }
  if (structurallyBroken && path.length < Math.min(8, messages.length)) {
    const ordered = [...messages].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
    const linear = ordered.map((message, index) => ({
      ...message,
      parentId: index > 0 ? ordered[index - 1].id : null,
      selectedChildId: index + 1 < ordered.length ? ordered[index + 1].id : undefined,
    }))
    return {
      ...session,
      messages: linear,
      rootMessageId: linear[0]?.id,
    }
  }
  const originalById = new Map(raw.map((message) => [message.id, message]))
  const untouched =
    messages.every((message) => {
      const original = originalById.get(message.id)
      return (
        !!original &&
        original.id === message.id &&
        (original.parentId ?? null) === (message.parentId ?? null) &&
        original.selectedChildId === message.selectedChildId
      )
    }) && (session.rootMessageId ?? undefined) === (rootMessageId ?? undefined)
  return untouched
    ? session
    : {
        ...session,
        messages,
        rootMessageId,
      }
}

/** 将线性消息列表规范化为单分支，保留消息 ID、内容及时间。 */
export const normalizeSession = (session: Session): Session =>
  session.rootMessageId !== undefined
    ? repairSessionTree(session)
    : {
        ...session,
        rootMessageId: session.messages[0]?.id ?? null,
        messages: session.messages.map((message, index, messages) => ({
          ...message,
          parentId: messages[index - 1]?.id ?? null,
          selectedChildId: messages[index + 1]?.id,
        })),
      }

/** 展示内容与请求上下文共用当前选中的分支路径。 */
export const getVisibleMessages = (session: Session): Message[] => {
  if (session.rootMessageId === undefined) {
    return session.messages
  }
  /*
   * 唯一真相优先：有 activeLeafId 就沿父链上溯，完全不看 selectedChildId。
   * 这样即使某个节点的选择被同步/修复写坏，用户当前看到的分支也不会变。
   */
  if (isUsableLeaf(session, session.activeLeafId)) {
    return chainToLeaf(session.messages, session.activeLeafId)
  }
  const byId = new Map(session.messages.map((message) => [message.id, message]))
  /*
   * 旧数据（没有 activeLeafId）:没记录选择时不写库、只在显示层兜底：
   * 选「子树最深」的子消息，避免旧数据/同步数据打开只剩一条。
   * 这里绝不能把兜底结果写回 selectedChildId —— 写了就变成「用户选择」，
   * 以后同步再按它重建，路径会被永久改掉（之前对话"消失"的根因之一）。
   */
  let children: Map<string, Message[]> | null = null
  let heights: Map<string, number> | null = null
  const subtreeHeight = (): Map<string, number> => {
    if (heights) {
      return heights
    }
    children = new Map()
    for (const message of session.messages) {
      const parentId = message.parentId ?? null
      if (parentId === null) continue
      const list = children.get(parentId)
      if (list) list.push(message)
      else children.set(parentId, [message])
    }
    const result = new Map<string, number>()
    const queue: Message[] = []
    for (const message of session.messages) {
      result.set(message.id, 1)
      if ((children.get(message.id)?.length ?? 0) === 0) queue.push(message)
    }
    while (queue.length > 0) {
      const child = queue.pop()!
      const parent = child.parentId ? byId.get(child.parentId) : undefined
      if (!parent) continue
      const next = (result.get(child.id) ?? 1) + 1
      if (next > (result.get(parent.id) ?? 1)) result.set(parent.id, next)
      const kidsNow = (children.get(parent.id) ?? []).filter((item) => item.id !== child.id)
      children.set(parent.id, kidsNow)
      if (kidsNow.length === 0) queue.push(parent)
    }
    heights = result
    return result
  }
  const childIndex = (): Map<string, Message[]> => {
    subtreeHeight()
    return children as Map<string, Message[]>
  }
  const path: Message[] = []
  const seen = new Set<string>()
  let cursor: Message | undefined = byId.get(String(session.rootMessageId))
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id)
    path.push(cursor)
    const explicit = cursor.selectedChildId ? byId.get(cursor.selectedChildId) : undefined
    if (explicit && explicit.id !== cursor.id && (explicit.parentId ?? null) === cursor.id) {
      cursor = explicit
      continue
    }
    const kids = childIndex().get(cursor.id) ?? []
    if (kids.length === 0) {
      break
    }
    const depth = subtreeHeight()
    const best = kids.reduce((pick, item) =>
      (depth.get(item.id) ?? 1) > (depth.get(pick.id) ?? 1) ? item : pick
    )
    cursor = best
  }
  return path
}

/**
 * 修正「可见链停在用户消息上」的旧数据。
 *
 * 官方 chat_session.current_message_id 有时停在那条提问上（它是会话游标，不是最后一条消息），
 * 早先的同步代码照抄这个游标，把下面已有的 AI 回复当成未选中的分支隐藏了 ——
 * 表现就是最后一轮只同步过来一句提问、翻到底也没有回答。
 *
 * 这里对已缓存的会话做一次就地修复：可见链末尾若是用户消息且它下面有回复，
 * 就选中最新的那条回复，继续往下走，直到停在一条 assistant 或真正的叶子。
 * 幂等：已经正常的会话原样返回（同一个对象引用，不会触发重渲染）。
 */
export const repairVisibleTail = (session: Session): Session => {
  if (session.rootMessageId === undefined || session.rootMessageId === null) {
    return session
  }
  const children = new Map<string | null, Message[]>()
  for (const message of session.messages) {
    const key = message.parentId ?? null
    const list = children.get(key)
    if (list) {
      list.push(message)
    } else {
      children.set(key, [message])
    }
  }
  const byId = new Map(session.messages.map((message) => [message.id, message]))
  const path: Message[] = []
  const seen = new Set<string>()
  let cursor: string | null = session.rootMessageId
  while (cursor) {
    const message = byId.get(cursor)
    if (!message || seen.has(message.id)) {
      break
    }
    seen.add(message.id)
    path.push(message)
    cursor = message.selectedChildId ?? null
  }
  const last = path.at(-1)
  if (!last) {
    return session
  }
  /*
   * 官方游标停在最后一轮、本地在这条消息下面继续聊过时，打开会话不能只显示到游标。
   * repaired 只做「向下延伸」：找本地最新消息，如果它是当前可见尾的子孙，就把中间
   * 每一层 selectedChildId 补上；不会改动当前路径上面的任何分支选择。
   */
  const newest = session.messages.reduce((latest, message) =>
    (message.createdAt ?? 0) > (latest.createdAt ?? 0) ? message : latest
  )
  if (newest && newest.id !== last.id) {
    const chain: Message[] = []
    const seenNewest = new Set<string>()
    let cursor: Message | undefined = newest
    while (cursor && !seenNewest.has(cursor.id)) {
      seenNewest.add(cursor.id)
      chain.push(cursor)
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
    }
    chain.reverse()
    const lastIndex = chain.findIndex((message) => message.id === last.id)
    if (lastIndex >= 0 && lastIndex < chain.length - 1) {
      const patched = new Map<string, string>()
      for (let i = lastIndex; i < chain.length - 1; i += 1) {
        patched.set(chain[i].id, chain[i + 1].id)
      }
      return {
        ...session,
        messages: session.messages.map((message) =>
          patched.has(message.id)
            ? { ...message, selectedChildId: patched.get(message.id) }
            : message
        ),
      }
    }
  }
  if (last.role !== 'user') {
    return session
  }
  // 末尾是用户消息：如果有回复，就顺下去（重新生成过就取最新那条）
  const replies = session.messages.filter((m) => (m.parentId ?? null) === last.id)
  if (replies.length === 0) {
    return session
  }
  const next = [...replies].sort((a, b) => a.createdAt - b.createdAt).at(-1)!
  const patched = new Map<string, string | undefined>([[last.id, next.id]])
  let tail: Message | undefined = next
  while (tail) {
    const kids = (children.get(tail.id) ?? []).sort((a, b) => a.createdAt - b.createdAt)
    const only = kids.at(-1)
    if (!only) {
      patched.set(tail.id, undefined)
      break
    }
    patched.set(tail.id, only.id)
    tail = only
  }
  return {
    ...session,
    messages: session.messages.map((message) =>
      patched.has(message.id) ? { ...message, selectedChildId: patched.get(message.id) } : message
    ),
  }
}

export type MessageVersions = { ids: string[]; index: number }

/** 一次遍历收集兄弟版本；版本列表未变化时复用旧对象与索引，避免流式正文更新重绘历史消息。 */
export const buildMessageVersions = (
  session: Session,
  previous: ReadonlyMap<string, MessageVersions>
): ReadonlyMap<string, MessageVersions> => {
  const groups = new Map<string | null, string[]>()
  for (const message of session.messages) {
    // 线性会话按自身归组；有根标记的会话按父节点归组，null/undefined 统一为同一个根分组。
    const key = session.rootMessageId === undefined ? message.id : parentKeyOf(message)
    const ids = groups.get(key)
    if (ids) {
      ids.push(message.id)
    } else {
      groups.set(key, [message.id])
    }
  }

  const versions = new Map<string, MessageVersions>()
  let unchanged = previous.size === session.messages.length
  for (const ids of groups.values()) {
    const cachedIds = previous.get(ids[0])?.ids
    const stableIds =
      cachedIds?.length === ids.length && ids.every((id, index) => id === cachedIds[index])
        ? cachedIds
        : ids
    ids.forEach((id, index) => {
      const cached = previous.get(id)
      const version =
        cached?.ids === stableIds && cached.index === index ? cached : { ids: stableIds, index }
      versions.set(id, version)
      if (version !== cached) {
        unchanged = false
      }
    })
  }
  return unchanged ? previous : versions
}

/** 新消息挂在指定父节点下，并选择新分支；原节点与其后续对话保持不变。 */
export const appendBranch = (
  original: Session,
  parentId: string | null,
  messages: Message[]
): Session => {
  const session = normalizeSession(original)
  const first = messages[0]
  if (!first) {
    return session
  }
  const appended: Session = {
    ...session,
    rootMessageId: parentId === null ? first.id : session.rootMessageId,
    messages: [
      ...session.messages.map((message) =>
        message.id === parentId ? { ...message, selectedChildId: first.id } : message
      ),
      ...messages.map((message, index) => ({
        ...message,
        parentId: messages[index - 1]?.id ?? parentId,
        selectedChildId: messages[index + 1]?.id,
      })),
    ],
  }
  // 发消息/重新生成/编辑之后，用户就停在最后一条新消息上
  return withActiveLeaf(appended, messages.at(-1)?.id ?? first.id, 'user')
}

/** 选中命中消息的祖先路径，保留该消息下已有的版本选择。 */
export const selectPathToMessage = (original: Session, messageId: string): Session | null => {
  if (getVisibleMessages(original).some((message) => message.id === messageId)) return original
  const session = normalizeSession(original)
  const byId = new Map(session.messages.map((message) => [message.id, message]))
  let current = byId.get(messageId)
  if (!current) return null
  const selections = new Map<string, string>()
  // 用 parentKeyOf 判断根：官方消息的根是 undefined，只写 !== null 会让循环提前失败。
  while (parentKeyOf(current) !== null) {
    const parentId = parentKeyOf(current)!
    if (selections.has(parentId)) return null
    const parent = byId.get(parentId)
    if (!parent) return null
    selections.set(parent.id, current.id)
    current = parent
  }
  const pinned: Session = {
    ...session,
    rootMessageId: current.id,
    messages: session.messages.map((message) => {
      const childId = selections.get(message.id)
      return childId && message.selectedChildId !== childId ? { ...message, selectedChildId: childId } : message
    }),
  }
  // 定位到某条消息后，继续沿这条分支已有的选择下探到末端（不要停在中间）
  let leaf = messageId
  for (;;) {
    const node = pinned.messages.find((item) => item.id === leaf)
    const next = node?.selectedChildId
    if (!next || !pinned.messages.some((item) => item.id === next)) {
      break
    }
    leaf = next
  }
  return withActiveLeaf(pinned, leaf, 'user')
}

/** 仅允许切换当前路径上某一节点的兄弟版本，恢复该版本已选中的后续分支。 */
export const selectVersion = (original: Session, messageId: string): Session => {
  const session = normalizeSession(original)
  const message = session.messages.find((item) => item.id === messageId)
  const parentId = message ? parentKeyOf(message) : null
  if (!message || !getVisibleMessages(session).some((item) => parentKeyOf(item) === parentId)) {
    return original
  }
  /*
   * 根分支靠 rootMessageId 表达，子分支靠父节点的 selectedChildId 表达。
   * 官方同步的根消息 parent 是 undefined：以前这里写 parentId === null，
   * 于是根版本被当成子版本处理 —— 既没有改 rootMessageId、也匹配不到父节点，
   * 会话原样返回（store 里还写了一次库），用户看到的就是「点了切换没反应」。
   */
  const switched: Session = {
    ...session,
    rootMessageId: parentId === null ? message.id : session.rootMessageId,
    messages: session.messages.map((item) =>
      item.id === parentId ? { ...item, selectedChildId: message.id } : item
    ),
  }
  /*
   * 切换版本后停在「该版本这一段」的末端：选中过后续对话就跟着走，
   * 没选中过就停在这条消息本身（不再靠显示层 undefined-下钻猜一条最长的）。
   */
  let leaf = message.id
  for (;;) {
    const node = switched.messages.find((item) => item.id === leaf)
    const next = node?.selectedChildId
    if (!next || !switched.messages.some((item) => item.id === next)) {
      break
    }
    leaf = next
  }
  return withActiveLeaf(switched, leaf, 'user')
}

/** 当前分支之外的一段对话（用来把「看不见的消息」列出来找回）。 */
export type HiddenBranchGroup = {
  /** 分叉点消息 id：这段是从这里岔出去的 */
  forkId: string | null
  /** 该分叉点上的兄弟版本数（含正在显示的这条） */
  versions: number
  /** 该段的消息条数 */
  count: number
  /** 其中用户发出的条数：>0 说明是「用户自己打的字」，优先展示 */
  userCount: number
  /** 该段最早/最晚时间 */
  from: number
  to: number
  /** 该段最深叶子，点「查看」就跳到它 */
  leafId: string
  /** 该段第一条消息（用户消息或回答）的文本摘要，仅供界面显示 */
  preview: string
}

/** 一段隐藏消息的首句摘要：用户消息取正文，回答取文本块。 */
const previewOf = (message: Message | undefined): string => {
  if (!message) {
    return ''
  }
  const text =
    message.role === 'user'
      ? message.content
      : message.blocks
          .flatMap((block) => (block.type === 'text' ? [block.text] : []))
          .join('')
  return text.replace(/\s+/g, ' ').trim().slice(0, 60)
}

/**
 * 列出「不在当前可见路径上」的消息段，按分叉点分组。
 *
 * 这是「聊天记录看起来消失」的找回入口：消息一条没少，只是挂在其他分支上，
 * 用户需要一个地方能看到并跳回去。分组按分叉点（而不是按子树），
 * 因为同一个问题下点了几次「重新生成」属于同一处，列成多条只会更难找。
 */
export const listHiddenBranches = (session: Session): HiddenBranchGroup[] => {
  const visible = getVisibleMessages(session)
  const onPath = new Set(visible.map((message) => message.id))
  if (onPath.size === session.messages.length) {
    return []
  }
  const children = new Map<string | null, Message[]>()
  for (const message of session.messages) {
    const key = message.parentId ?? null
    const list = children.get(key)
    if (list) list.push(message)
    else children.set(key, [message])
  }
  const forks = new Set<string | null>()
  for (const message of session.messages) {
    if (onPath.has(message.id)) {
      forks.add(message.id)
    }
  }
  const groups: HiddenBranchGroup[] = []
  for (const forkId of forks) {
    const siblings = (children.get(forkId) ?? []).filter((message) => !onPath.has(message.id))
    if (siblings.length === 0) {
      continue
    }
    const allSiblings = children.get(forkId) ?? []
    for (const sibling of siblings) {
      // 从该分支出发收集整段（含后续所有子消息）
      const stack: Message[] = [sibling]
      const collected: Message[] = []
      const seen = new Set<string>()
      let leaf = sibling
      let leafTime = sibling.createdAt
      while (stack.length > 0) {
        const current = stack.pop()!
        if (seen.has(current.id) || onPath.has(current.id)) continue
        seen.add(current.id)
        collected.push(current)
        if (current.createdAt >= leafTime) {
          leaf = current
          leafTime = current.createdAt
        }
        for (const child of children.get(current.id) ?? []) {
          if (!onPath.has(child.id)) stack.push(child)
        }
      }
      if (collected.length === 0) continue
      const times = collected.map((message) => message.createdAt).filter(Number.isFinite)
      groups.push({
        forkId,
        versions: allSiblings.length,
        count: collected.length,
        userCount: collected.filter((message) => message.role === 'user').length,
        from: Math.min(...times),
        to: Math.max(...times),
        leafId: leaf.id,
        preview: previewOf(sibling),
      })
    }
  }
  groups.sort((left, right) => right.to - left.to)
  return groups
}

/**
 * 整个会话里「最新的那条消息」所在的叶子。
 *
 * 用来判断用户是不是停在一条较早的分支上：如果当前可见尾不是它，
 * 说明别的分支上还有更新的对话（可能是同步/游标回退后新消息挂错了父节点），
 * 界面要提示「回到最新」。
 */
export const newestLeafId = (session: Session): string | null => {
  if (session.messages.length === 0) {
    return null
  }
  const parents = new Set<string>()
  for (const message of session.messages) {
    if (message.parentId) {
      parents.add(message.parentId)
    }
  }
  let newest: Message | undefined
  for (const message of session.messages) {
    if (parents.has(message.id)) {
      continue
    }
    if (!newest || (message.createdAt ?? 0) > (newest.createdAt ?? 0)) {
      newest = message
    }
  }
  return newest?.id ?? null
}

/** 「整理成一条连续主线」的结果：接回了哪些段落，隐藏还剩多少。 */
export type LinearRepairResult = {
  session: Session
  /** 真正接回主线的消息条数 */
  spliced: number
  /** 接回的段落摘要（给用户看） */
  segments: { count: number; userCount: number; from: number; to: number; preview: string }[]
}

/**
 * 把「时间上被拆散」的隐藏段落接回主线，形成一条连续对话。
 *
 * 背景：某些会话在刷新/同步后，新消息被挂到了很早的分叉点下面，
 * 主线于是从 9-19 直接跳到 9-29，中间 9 天变成一条隐藏分支。
 * 这里只接「整段时间都夹在主线相邻两条之间」的隐藏段落——它们本来就该在主线里；
 * 真正的重答版本（同一时刻的多个回答）仍然保留为可切换分支，一条消息都不删。
 */
export const repairSplitConversation = (session: Session): LinearRepairResult => {
  const visible = getVisibleMessages(session)
  if (visible.length < 2) {
    return { session, spliced: 0, segments: [] }
  }
  const onPath = new Set(visible.map((message) => message.id))
  const children = new Map<string | null, Message[]>()
  for (const message of session.messages) {
    const key = message.parentId ?? null
    const list = children.get(key)
    if (list) list.push(message)
    else children.set(key, [message])
  }
  const collect = (root: Message): Message[] => {
    const out: Message[] = []
    const stack = [root]
    const seen = new Set<string>()
    while (stack.length > 0) {
      const node = stack.pop()!
      if (seen.has(node.id) || onPath.has(node.id)) continue
      seen.add(node.id)
      out.push(node)
      for (const child of children.get(node.id) ?? []) stack.push(child)
    }
    return out
  }
  const heights = new Map<string, number>()
  const height = (node: Message): number => {
    const cached = heights.get(node.id)
    if (cached !== undefined) return cached
    let best = 0
    for (const child of children.get(node.id) ?? []) {
      if (onPath.has(child.id)) continue
      best = Math.max(best, height(child) + 1)
    }
    heights.set(node.id, best)
    return best
  }
  /** 子树里挑一条主链：最长优先，其次时间靠前。 */
  const bestChain = (root: Message): Message[] => {
    const chain: Message[] = []
    const seen = new Set<string>()
    let cursor: Message | undefined = root
    while (cursor && !seen.has(cursor.id) && !onPath.has(cursor.id)) {
      seen.add(cursor.id)
      chain.push(cursor)
      const kids: Message[] = (children.get(cursor.id) ?? []).filter(
        (kid: Message) => !onPath.has(kid.id)
      )
      kids.sort(
        (left: Message, right: Message) =>
          height(right) - height(left) || left.createdAt - right.createdAt
      )
      cursor = kids[0]
    }
    return chain
  }
  /* 找出落在主线相邻两条之间、整段都在该时间窗内的隐藏段落 */
  const splices = new Map<string, Message[][]>()
  const segments: LinearRepairResult['segments'] = []
  for (let i = 0; i < visible.length - 1; i += 1) {
    const from = visible[i].createdAt
    const to = visible[i + 1].createdAt
    if (to <= from) continue
    for (const hiddenRoot of (children.get(visible[i].id) ?? []).filter((kid) => !onPath.has(kid.id))) {
      const subtree = collect(hiddenRoot)
      /*
       * 门槛：至少 5 条、且至少 1 条是用户发的。
       * 纯 AI 重答（同一问题的多个回答）只是版本，不该被塞进主线；
       * 时间整段落在两条主线消息之间，才说明它本来就是这段对话的一部分。
       */
      if (subtree.length < 5) continue
      if (!subtree.some((message) => message.role === 'user')) continue
      const times = subtree.map((message) => message.createdAt)
      if (Math.min(...times) < from || Math.max(...times) > to) continue
      const chain = bestChain(hiddenRoot)
      if (chain.length === 0) continue
      const list = splices.get(visible[i].id) ?? []
      list.push(chain)
      splices.set(visible[i].id, list)
      segments.push({
        count: subtree.length,
        userCount: subtree.filter((message) => message.role === 'user').length,
        from: Math.min(...times),
        to: Math.max(...times),
        preview: previewOf(chain[0]),
      })
    }
  }
  if (segments.length === 0) {
    return { session, spliced: 0, segments: [] }
  }
  /* 组装新主线：可见路径 + 每个分叉点前后插入接回的段落 */
  const order: Message[] = []
  const emitted = new Set<string>()
  const push = (message: Message) => {
    if (emitted.has(message.id)) return
    emitted.add(message.id)
    order.push(message)
  }
  const byId = new Map(session.messages.map((message) => [message.id, message]))
  for (let i = 0; i < visible.length; i += 1) {
    if (i > 0) {
      for (const chain of splices.get(visible[i - 1].id) ?? []) {
        for (const item of chain) push(item)
      }
    }
    push(visible[i])
  }
  const onOrder = new Map(order.map((message, index) => [message.id, index]))
  const rewritten = session.messages.map((message) => ({ ...message }))
  const rewrittenById = new Map(rewritten.map((message) => [message.id, message]))
  for (let i = 0; i < order.length; i += 1) {
    const target = rewrittenById.get(order[i].id)
    if (target) {
      target.parentId = i === 0 ? null : order[i - 1].id
    }
  }
  /* 其余分支保持挂回主线上的祖先，避免产生孤儿 */
  for (const message of rewritten) {
    if (onOrder.has(message.id)) continue
    const parent = message.parentId ? rewrittenById.get(message.parentId) : undefined
    if (parent && (onOrder.has(parent.id) || rewrittenById.has(parent.id))) {
      continue
    }
    let cursor = message.parentId ? byId.get(message.parentId) : undefined
    const seen = new Set<string>()
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id)
      if (onOrder.has(cursor.id)) break
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined
    }
    message.parentId = cursor && onOrder.has(cursor.id) ? cursor.id : null
  }
  const next = withActiveLeaf(
    { ...session, messages: rewritten },
    order.at(-1)?.id ?? null,
    'user'
  )
  return {
    session: next,
    spliced: segments.reduce((total, segment) => total + segment.count, 0),
    segments,
  }
}

/** 隐藏消息总数：给会话列表徽标与顶部提示条用。 */
export const countHiddenMessages = (session: Session): number =>
  Math.max(0, session.messages.length - getVisibleMessages(session).length)

/** 分支树索引：按父节点归组，根节点单独列出。 */
export type BranchIndex = {
  byId: Map<string, Message>
  children: Map<string | null, Message[]>
  roots: Message[]
}

export const indexBranches = (messages: readonly Message[]): BranchIndex => {
  const byId = new Map<string, Message>()
  const children = new Map<string | null, Message[]>()
  const roots: Message[] = []
  for (const message of messages) {
    byId.set(message.id, message)
    const parent = parentKeyOf(message)
    if (parent === null) {
      roots.push(message)
      continue
    }
    const siblings = children.get(parent)
    if (siblings) {
      siblings.push(message)
    } else {
      children.set(parent, [message])
    }
  }
  return { byId, children, roots }
}

/** 一棵子树的最长深度（叶子为 0），用于「没记录时默认最长分支」。 */
const subtreeDepth = (
  id: string,
  index: BranchIndex,
  memo: Map<string, number>,
  visiting = new Set<string>()
): number => {
  const cached = memo.get(id)
  if (cached !== undefined) {
    return cached
  }
  // 损坏数据可能有环：遇到正在访问的节点按叶子处理，避免无限递归。
  if (visiting.has(id)) {
    return 0
  }
  visiting.add(id)
  let depth = 0
  for (const child of index.children.get(id) ?? []) {
    depth = Math.max(depth, 1 + subtreeDepth(child.id, index, memo, visiting))
  }
  visiting.delete(id)
  memo.set(id, depth)
  return depth
}

/** 同一父节点下默认选中的子分支：最长的那条；等长时取更晚创建的。 */
export const pickLongestChild = (
  parentId: string,
  index: BranchIndex,
  memo = new Map<string, number>()
): Message | undefined => {
  let best: Message | undefined
  let bestDepth = -1
  for (const child of index.children.get(parentId) ?? []) {
    const depth = subtreeDepth(child.id, index, memo)
    if (
      depth > bestDepth ||
      (depth === bestDepth && (!best || child.createdAt >= best.createdAt))
    ) {
      best = child
      bestDepth = depth
    }
  }
  return best
}

/** 没有 rootMessageId 时默认选哪条根：同样是整棵树里最长的分支。 */
export const pickLongestRoot = (index: BranchIndex): Message | undefined => {
  const memo = new Map<string, number>()
  let best: Message | undefined
  let bestDepth = -1
  for (const root of index.roots) {
    const depth = subtreeDepth(root.id, index, memo)
    if (
      depth > bestDepth ||
      (depth === bestDepth && (!best || root.createdAt >= best.createdAt))
    ) {
      best = root
      bestDepth = depth
    }
  }
  return best
}

/**
 * 合并分支选中状态：base（例如官方按 current_message_id 还原的树）优先，
 * preferred（本地用户最后停留的分支）覆盖 base。
 *
 * 本地切换分支只存在本机、不会写回官方服务器，所以官方刷新/重开必须让本地选择优先；
 * 两边都没记录的位置，默认选最长的那条分支（而不是固定第一条）。
 */
export const preserveBranchSelections = (
  base: Session,
  preferred: Session | null,
  messages: Message[],
  options?: { preserveBaseStop?: boolean; preserveLocalLatest?: boolean }
): Session => {
  const index = indexBranches(messages)
  const isRoot = (id: string | null | undefined): id is string =>
    !!id && index.byId.has(id) && parentKeyOf(index.byId.get(id)!) === null
  const validChild = (parent: Message, childId: string | null | undefined): childId is string =>
    !!childId && (index.children.get(parent.id) ?? []).some((child) => child.id === childId)
  const selected = new Map<string, string>()
  const apply = (session: Session | null | undefined) => {
    if (!session) {
      return
    }
    for (const message of session.messages) {
      if (validChild(message, message.selectedChildId)) {
        selected.set(message.id, message.selectedChildId)
      }
    }
  }
  apply(base)
  apply(preferred)

  /*
   * 把「当前可见路径」本身也钉住：selectedChildId 缺失/被去重替换时，
   * 单靠逐节点的选择无法还原用户正在看的那条分支，refresh 后会被最长分支带偏。
   * 本地最后一条消息更新（通常是刚才还在聊）时以本地路径为准；否则以官方路径为准。
   */
  const tailOf = (session: Session | null | undefined) =>
    session ? getVisibleMessages(session).at(-1) : undefined
  const newestOf = (session: Session | null | undefined) => {
    if (!session?.messages.length) {
      return undefined
    }
    return session.messages.reduce((latest, message) =>
      (message.createdAt ?? 0) > (latest.createdAt ?? 0) ? message : latest
    )
  }
  /*
   * 刷新/同步后官方游标可能停在「官方最后一轮」，本地后续消息挂在它下面。
   * 仅按可见路径找不到这些消息；这里改用本地最新消息所在路径，确保本地续聊不丢。
   */
  const baseTailMessage = tailOf(base)
  const preferredNewest = options?.preserveLocalLatest ? newestOf(preferred) : undefined
  const latestIsNewer =
    !!preferredNewest &&
    (preferredNewest.createdAt ?? 0) >= (baseTailMessage?.createdAt ?? 0)
  const baseTail = baseTailMessage?.id
  const preferredTail = latestIsNewer ? preferredNewest!.id : tailOf(preferred)?.id
  const isDescendant = (candidate: string | undefined, ancestor: string | undefined) => {
    if (!candidate || !ancestor) {
      return false
    }
    let cursor = index.byId.get(candidate)
    const seen = new Set<string>()
    while (cursor && !seen.has(cursor.id)) {
      if (cursor.id === ancestor) {
        return true
      }
      seen.add(cursor.id)
      cursor = cursor.parentId ? index.byId.get(cursor.parentId) : undefined
    }
    return false
  }
  /*
   * 官方分支比本地更靠后（是本地叶子的后继）→ 用官方，能看到新回复；
   * 官方是旧分支、或两边已经分叉 → 保持用户本地正在看的路径。
   */
  const primary =
    preferredTail && baseTail
      ? isDescendant(baseTail, preferredTail)
        ? base
        : preferred
      : preferred ?? base
  const pinVisiblePath = (session: Session | null | undefined) => {
    if (!session) {
      return
    }
    const visible = getVisibleMessages(session)
    for (let i = 0; i < visible.length - 1; i += 1) {
      const parent = visible[i]
      const child = visible[i + 1]
      if (validChild(parent, child.id)) {
        selected.set(parent.id, child.id)
      }
    }
  }
  const pinPathTo = (session: Session | null | undefined, targetId: string | undefined) => {
    if (!session || !targetId || !index.byId.has(targetId)) {
      return
    }
    const chain: Message[] = []
    let cursor: Message | undefined = index.byId.get(targetId)
    const seen = new Set<string>()
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id)
      chain.push(cursor)
      cursor = cursor.parentId ? index.byId.get(cursor.parentId) : undefined
    }
    chain.reverse()
    for (let i = 0; i < chain.length - 1; i += 1) {
      if (validChild(chain[i], chain[i + 1].id)) {
        selected.set(chain[i].id, chain[i + 1].id)
      }
    }
  }
  if (primary === preferred) {
    pinVisiblePath(base)
    pinVisiblePath(preferred)
    pinPathTo(preferred, preferredNewest?.id)
  } else {
    pinVisiblePath(preferred)
    pinVisiblePath(base)
  }

  /*
   * 官方游标可能故意停在某条消息上（不显示它后面创建的隐藏分支）。
   * 这个位置如果本地也没有明确选择，就不要用「最长分支」把它往后翻。
   */
  const stoppedAt = options?.preserveBaseStop ? getVisibleMessages(base).at(-1)?.id : undefined
  const memo = new Map<string, number>()
  for (const parentId of index.children.keys()) {
    if (parentId === null || selected.has(parentId) || parentId === stoppedAt) {
      continue
    }
    const best = pickLongestChild(parentId, index, memo)
    if (best) {
      selected.set(parentId, best.id)
    }
  }

  const rootMessageId = isRoot(primary?.rootMessageId)
    ? primary!.rootMessageId!
    : isRoot(preferred?.rootMessageId)
      ? preferred!.rootMessageId!
      : isRoot(base.rootMessageId)
        ? base.rootMessageId!
        : (pickLongestRoot(index)?.id ?? null)

  return {
    ...base,
    rootMessageId,
    messages: messages.map((message) =>
      selected.has(message.id)
        ? { ...message, selectedChildId: selected.get(message.id) }
        : message
    ),
  }
}

/**
 * 修复旧数据里「中间节点没有 selectedChildId」导致会话只显示到一半的问题：
 * 缺失的选择按最长分支补齐；已有选择保持不变。
 */
/**
 * 旧数据一次性迁移：没有 activeLeafId 时，用旧版可见链的尾把它补上。
 * 结果带 activeLeafSource='migrated'，调用方可据此决定是否需要写库（只需写一次）。
 */
export const migrateActiveLeaf = (session: Session): Session => {
  if (session.activeLeafId !== undefined) {
    return session
  }
  const visible = getVisibleMessages(session)
  const leaf = visible.at(-1)?.id ?? null
  if (leaf === null) {
    return { ...session, activeLeafId: null, activeLeafSource: 'migrated' }
  }
  return withActiveLeaf(session, leaf, 'migrated')
}

export const repairBranchSelections = (session: Session): Session => {
  const base = normalizeSession(session)
  const index = indexBranches(base.messages)
  const missing = base.messages.some(
    (message) =>
      (index.children.get(message.id)?.length ?? 0) > 0 &&
      !(message.selectedChildId &&
        index.children.get(message.id)!.some((child) => child.id === message.selectedChildId))
  )
  const rootId = base.rootMessageId
  const rootValid =
    !!rootId &&
    index.byId.has(rootId) &&
    parentKeyOf(index.byId.get(rootId)!) === null
  if (!missing && (rootValid || index.roots.length === 0)) {
    // normalizeSession 可能已经修了结构（孤儿/环），这里必须返回修复后的对象，
    // 否则「结构修复」会被这一步静默丢弃。
    return base
  }
  return preserveBranchSelections(base, null, base.messages)
}

