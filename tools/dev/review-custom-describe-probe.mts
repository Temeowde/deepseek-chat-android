// 只读对抗评审用临时探针 2：验证 custom 通道错误丢失 status 之后，
// describeReply 还会不会给出官方通道那套「去填 Key / 去充值」操作，以及上下文超限救援是否还能触发。
/* eslint-disable */
// @ts-nocheck

const win: any = {
  chatDisplayPrefs: { read: (_k: string, fallback: string) => fallback, save: () => true },
  addEventListener: () => {},
  removeEventListener: () => {},
  setTimeout: (fn: any, ms?: number) => setTimeout(fn, ms),
  clearTimeout: (id: any) => clearTimeout(id),
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
}
;(globalThis as any).window = win
;(globalThis as any).localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} }
;(globalThis as any).__API_ORIGIN__ = 'https://api.deepseek.com'

const { describeReply, getContextLimit } = await import('../../web/src/services/chat/describe.js')
const { ApiError } = await import('../../web/src/services/api/client.js')

const replyOf = (error: any) => ({
  id: 'r',
  role: 'assistant',
  createdAt: 0,
  status: 'error',
  blocks: [],
  model: 'm',
  provider: 'custom',
  thinking: false,
  search: false,
  prefix: true,
  error,
})

const show = (label: string, reply: any) => {
  const notice = describeReply(reply)
  console.log(`\n${label}`)
  console.log(`  notice: ${JSON.stringify(notice)}`)
  console.log(`  getContextLimit(error.message): ${getContextLimit(reply.error?.message)}`)
}

// 1) 现状：custom 通道把上游 401 翻译成中文，但 ApiError 只有 kind/message，status 丢失
show('custom 401（现在：kind=protocol，status=undefined）', replyOf({
  kind: 'protocol',
  message: 'API Key 无效或没有权限（HTTP 401）：Incorrect API key provided: sk-xxx',
  status: undefined,
}))

// 2) 对照：WorkBuddy/官方通道会带 status，describe 会给出「去填 Key」动作
show('对照 401（kind=http，status=401）', replyOf({
  kind: 'http',
  message: 'Incorrect API key provided: sk-xxx',
  status: 401,
}))

// 3) 余额不足：custom 现状 vs 带 status
show('custom 402（status=undefined）', replyOf({
  kind: 'protocol',
  message: '账户余额或额度不足（HTTP 402）：Insufficient Balance',
  status: undefined,
}))
show('对照 402（status=402）', replyOf({ kind: 'http', message: 'Insufficient Balance', status: 402 }))

// 4) 5xx：custom 现状 vs 带 status
show('custom 500（status=undefined）', replyOf({
  kind: 'protocol',
  message: 'Internal server error',
  status: undefined,
}))
show('对照 500（status=500）', replyOf({ kind: 'http', message: 'Internal server error', status: 500 }))

// 5) 上下文超限：供应商常见文案能不能触发「压缩上下文并继续」
show('custom 上下文超限 A（This model maximum context length）', replyOf({
  kind: 'protocol',
  status: undefined,
  message:
    '这轮上下文超出模型上限，先压缩上下文或新建对话再试：This model\'s maximum context length is 128000 tokens. However, your messages resulted in 150000 tokens.',
}))
show('custom 上下文超限 B（context_length_exceeded 常见 400 文案）', replyOf({
  kind: 'protocol',
  status: undefined,
  message:
    '这轮上下文超出模型上限，先压缩上下文或新建对话再试：{"error":{"message":"context_length_exceeded","type":"invalid_request_error"}}',
}))
show('custom 上下文超限 C（Google/Gemini 风格 400）', replyOf({
  kind: 'protocol',
  status: undefined,
  message:
    '这轮上下文超出模型上限，先压缩上下文或新建对话再试：{"error":{"message":"The input token count (150000) exceeds the maximum number of tokens allowed (1048576)."}}',
}))
