import { compressSessionContext, type CompressProgress } from './contextCompression.js'
import { regenerateReply } from './store.js'
import { showToast } from '../../components/base/toastState.js'

/**
 * 压缩任务不能存在 AssistantMessage 组件里：
 * 用户切到别的对话时组件会卸载，进度/按钮状态就丢了，看起来像“压缩消失、又变回去”。
 * 这里按会话保存任务状态，UI 只订阅；切换会话后任务继续跑，回来还能看到进度和结果。
 */
export type CompressionJob = {
  sessionId: string
  messageId: string
  status: 'running' | 'done' | 'error' | 'cancelled'
  startedAt: number
  progress: CompressProgress | null
  coveredRounds: number
  error: string
  resultRounds: number
}

const jobs = new Map<string, CompressionJob>()
const controllers = new Map<string, AbortController>()
const listeners = new Set<() => void>()
let version = 0

const bump = () => {
  version += 1
  listeners.forEach((listener) => listener())
}

export const subscribeCompressionJobs = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const compressionJobsVersion = () => version

export const getCompressionJob = (sessionId: string): CompressionJob | undefined => jobs.get(sessionId)

export const startCompressionJob = (options: {
  sessionId: string
  messageId: string
  limitTokens?: number | null
  questionTokens?: number
}): void => {
  const { sessionId, messageId, limitTokens, questionTokens } = options
  if (jobs.get(sessionId)?.status === 'running') {
    return
  }
  const controller = new AbortController()
  controllers.set(sessionId, controller)
  const job: CompressionJob = {
    sessionId,
    messageId,
    status: 'running',
    startedAt: Date.now(),
    progress: null,
    coveredRounds: 0,
    error: '',
    resultRounds: 0,
  }
  jobs.set(sessionId, job)
  bump()
  void (async () => {
    try {
      const result = await compressSessionContext(
        sessionId,
        limitTokens,
        questionTokens,
        (progress) => {
          job.progress = progress
          job.coveredRounds = progress.coveredRounds
          bump()
        },
        controller.signal,
      )
      job.status = 'done'
      job.resultRounds = result.coveredRounds
      job.progress = null
      bump()
      showToast(
        document.documentElement.lang.startsWith('en')
          ? `Compressed ${result.coveredRounds} earlier turns; retrying…`
          : `已压缩前 ${result.coveredRounds} 轮对话，正在继续回答…`
      )
      // 压缩完成后自动重试原来失败的那条回答；即使用户已经切走也继续。
      try {
        regenerateReply(sessionId, messageId)
      } catch {
        // 压缩成功但重试失败：不要把它误报成压缩失败，用户可手动重新生成。
      }
    } catch (error) {
      if (controller.signal.aborted) {
        job.status = 'cancelled'
        job.error = '已取消压缩'
        showToast(document.documentElement.lang.startsWith('en') ? 'Compression cancelled; progress saved' : '已取消压缩，进度已保存')
      } else {
        job.status = 'error'
        job.error = error instanceof Error ? error.message : String(error)
        showToast((document.documentElement.lang.startsWith('en') ? 'Compression failed: ' : '压缩失败：') + job.error)
      }
      bump()
    } finally {
      controllers.delete(sessionId)
    }
  })()
}

export const cancelCompressionJob = (sessionId: string): void => {
  controllers.get(sessionId)?.abort()
}
