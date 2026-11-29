import type { TranslationMessage } from '../../i18n/index.js'
import type { ApiErrorKind } from '../api/client.js'
import type {
  MessageUsage,
  ServerToolBlock,
  StopDetails,
  StopReason,
  TextCitation,
} from '../api/types.js'

/**
 * 消息附件。id 是本地标识（IndexedDB files 表的主键，原件按它存储，所有引用同一 id 的消息共用一份），
 * 导入的附件沿用导出产物里的文件 ID；本地没有原件的附件只展示文件名，不进入请求。
 * serverId 是 Files API 返回的 file_id，导入的数据或尚未上传成功的文件为 null，发送前补传。
 */
export type FileAttachment = {
  id: string
  serverId: string | null
  name: string
  size: number
  /** 附件类别；导入时沿用归档的 is_image，不由 MIME 识别结果决定。 */
  isImage: boolean
  /** 具体 MIME；导入时没有原件或无法识别的为空字符串，不影响图片身份。 */
  mimeType: string
  /** 本地原件副本；仅发送过程中的内存快照带，不落库。 */
  blob?: Blob
  /** 内联图片：非 DeepSeek 通道直接放进请求，不经过 Files API。 */
  inlineImage?: { mediaType: string; data: string }
  /**
   * 文本附件正文（发送过程中的内存快照，不落库）。
   * DeepSeek 官方通道把它作为内联 document 块发送，避免拼进提问正文后撞 32,768 tokens 单条上限。
   */
  documentText?: string
  /**
   * 原件还在远端时可直接访问的地址（目前只有官方会话同步写入，来自官方文件的 signed_path）。
   * 本地还没有原件时用作展示兜底，后台补下成功后仍以 IndexedDB 原件为准。
   */
  remoteUrl?: string
  /**
   * 缩略图地址（官方 CDN 的 ?ty=t）；列表展示优先用它，原图只在补下/发送时用。
   * 与 remoteUrl 同样来自官方文件 signed_path。
   */
  remoteThumbUrl?: string
}

/** 本地消息的分支关系；字段缺省时按线性消息列表处理。 */
type MessageBranch = {
  parentId?: string | null
  /** 当前选中的下一条消息；切换版本时保留每条分支原有的选择。 */
  selectedChildId?: string
}

export type UserMessage = MessageBranch & {
  id: string
  role: 'user'
  content: string
  files: FileAttachment[]
  createdAt: number
}

/** 思考块：thinking_delta 累积，签名随 signature_delta 到达；历史轮次的思考服务端会丢弃，不回传 */
export type ThinkingPart = {
  type: 'thinking'
  thinking: string
  signature?: string
  /** content_block_start 的时间；没有事件时间的历史块缺省 */
  startedAt?: number
  /** content_block_stop（或回复结束）的时间 */
  endedAt?: number
  /** 仅有耗时、没有事件时间时保存秒数。 */
  elapsedSeconds?: number
}

/** 文本块：text_delta 累积，citations_delta 追加引用 */
export type TextPart = {
  type: 'text'
  text: string
  citations?: TextCitation[]
  /** 服务端提示文案，仅用于展示，不作为模型回答参与上下文或续写。 */
  isTemplate?: boolean
}

/** 服务端工具调用与结果块按协议原样保存；历史请求只回传 read_link 调用与结果 */
export type ReplyBlock = ThinkingPart | TextPart | ServerToolBlock

/**
 * pending：已发出请求，还没收到事件；streaming：正在接收；
 * done：收到 message_stop；stopped：用户停止或页面关闭；error：请求或流出错
 */
export type ReplyStatus = 'pending' | 'streaming' | 'done' | 'stopped' | 'error'

export type AssistantMessage = MessageBranch & {
  id: string
  role: 'assistant'
  createdAt: number
  /** 实际请求的模型名（官方通道 deepseek-flash / deepseek-v4-pro，第三方通道为各自的模型名）；未记录时为 null。 */
  model: string | null
  /** 本轮实际走的通道：搜索/附件会把自定义通道强制切到 DeepSeek，此时记录 deepseek。 */
  provider?: 'deepseek' | 'workbuddy' | 'custom'
  /** 请求时是否开启深度思考 */
  thinking?: boolean
  /** 请求时是否声明 deepseek_web_search；关闭时仍声明 deepseek_read_url */
  search?: boolean
  /** 本轮请求的系统信息快照；各回答版本独立保存，续写沿用。历史消息中缺省的快照保持为空。 */
  latestReminder?: string
  /** 是否允许作为续写前缀；仍需满足回复状态与内容限制。 */
  prefix: boolean
  localFeedback?: 'like' | 'dislike' | null
  status: ReplyStatus
  /** 可识别的内容块按接收顺序排列；续写产生的块追加在已有块之后 */
  blocks: ReplyBlock[]
  stopReason?: StopReason
  stopDetails?: StopDetails
  /** 最近一次请求的用量，续写后更新 */
  usage?: MessageUsage
  error?: {
    /** upload：发送前补传附件失败，请求没有发出 */
    kind: ApiErrorKind | 'upload'
    message: string
    status?: number
    localMessage?: TranslationMessage
    /** 仅 upload：重新上传是否可能成功（网络、限流、服务端繁忙）；过大、格式不支持为 false */
    retryable?: boolean
    /**
     * 仅上下文/输入超限：区分"历史太长把总请求撑爆"还是"当前这条本身太大"。
     * history → 压缩历史有用；input → 压历史没用，应截断本体重发。
     */
    overflow?: 'history' | 'input'
    /** 仅上下文/输入超限：本轮提问（含附件注入文本）的估算 token，用于压缩时预留空间。 */
    questionTokens?: number
  }
}

export type Message = UserMessage | AssistantMessage

export type HistorySearchTarget = { messageId: string; query: string }
export type HistoryLocation = HistorySearchTarget & { sessionId: string }

export type Session = {
  id: string
  title: string
  pinned?: boolean
  createdAt: number
  updatedAt: number
  /** 包含所有分支的消息，按创建顺序存储。 */
  messages: Message[]
  /** undefined 表示线性消息列表；null 表示空会话。 */
  rootMessageId?: string | null
  /**
   * 唯一显示真相：用户当前「停在哪条消息」。祖先链（root→leaf）就是可见路径。
   *
   * - string：leaf 消息 id
   * - null：空会话
   * - undefined：旧数据，尚未迁移（走恢复优先级，见 branchLeaf.ts）
   *
   * 刻意不复用 rootMessageId/selectedChildId：那两个是「树的结构」，
   * 会被同步/修复/最长分支兜底反复改写，不能表达「用户此刻看到哪」。
   */
  activeLeafId?: string | null
  /** leaf 的来源，决定能否写库；不参与显示计算。 */
  activeLeafSource?: 'user' | 'migrated' | 'imported' | 'follow-official'
  /** 最近停过的 leaf（新→旧），用于「回到原分支」和 leaf 失效恢复。 */
  activeLeafHistory?: string[]
}

/** 会话列表元数据；消息只在打开会话时加载。 */
export type SessionSummary = Pick<Session, 'id' | 'title' | 'pinned' | 'createdAt' | 'updatedAt'>

/** 显式提取字段，避免将完整会话的消息带进列表。 */
export const toSessionSummary = (session: SessionSummary): SessionSummary => ({
  id: session.id,
  title: session.title,
  pinned: session.pinned === true,
  createdAt: session.createdAt,
  updatedAt: session.updatedAt,
})
