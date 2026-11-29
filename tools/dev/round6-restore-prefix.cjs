const fs = require('node:fs')
const p = 'C:/Users/zzzy/Desktop/1121/ds-merged/web/src/services/custom/stream.ts'
let body = fs.readFileSync(p, 'utf8')

if (body.includes('const thinkingBodyExtras')) throw new Error('already has thinkingBodyExtras, abort')

const prefix = `/**
 * 自定义 OpenAI 兼容供应商的流式聊天：复用 WorkBuddy 的 OpenAI → 应用事件翻译，
 * 只把底层桥换成 CustomAndroid。
 *
 * 第三方供应商五花八门，这里额外做几件事提高成功率：
 *   1. 报错翻译成中文人话（401/429/404/400 等常见情况给出具体原因）；
 *   2. 限流 / 5xx / 网络抖动自动重试一次；
 *   3. 模型不支持图片（历史里带图会 400）时，去掉图片重试一次；
 *   4. 思考参数按已知厂商补，被拒时自动退回。
 */

import { ApiError } from '../api/client.js'
import { translate } from '../../i18n/index.js'
import { showToast } from '../../components/base/toastState.js'
import type { MessageStreamEvent } from '../api/types.js'
import {
  openAIBody,
  StreamTranslator,
  type WorkBuddyRequest,
} from '../workbuddy/stream.js'
import { customAvailable, getCustomConfig, openCustomStream } from './bridge.js'

/**
 * 不少 OpenAI 兼容厂商默认不开思考，要在请求体里显式打开，而且各家的字段名都不一样。
 * 这里只对认识的域名追加参数：不认识的域名原样发送，免得严格校验的服务端拒收未知字段。
 */
const thinkingBodyExtras = (baseUrl: string): Record<string, unknown> => {
  let host = ''
  try {
    host = new URL(baseUrl).hostname.toLowerCase()
  } catch {
    return {}
  }
  if (host.endsWith('openrouter.ai')) {
    return { reasoning: { enabled: true } }
  }
  if (host.endsWith('deepseek.com') || host.endsWith('bigmodel.cn') || host.endsWith('moonshot.cn') || host.endsWith('moonshot.ai')) {
    return { thinking: { type: 'enabled' } }
  }
  if (host.endsWith('volces.com')) {
    // 火山方舟用的是 thinking.type（不是 enable_thinking）
    return { thinking: { type: 'enabled' } }
  }
  if (host.endsWith('siliconflow.cn') || host.endsWith('siliconflow.com') || host.endsWith('aliyuncs.com')) {
    return { enable_thinking: true }
  }
  return {}
}

/** 从供应商返回的错误文本里挖出可读信息（常见是 {"error":{"message":"..."}}） */
const errorDetail = (raw: string): string => {
  const text = raw.trim()
  const jsonStart = text.indexOf('{')
  if (jsonStart >= 0) {
    try {
      const parsed = JSON.parse(text.slice(jsonStart)) as {
        error?: { message?: string; code?: string } | string
        message?: string
        msg?: string
      }
      const error = parsed.error
      if (error && typeof error === 'object') {
        const detail = (error.message || error.code || '').trim()
        if (detail) {
          return detail
        }
      }
      if (typeof error === 'string' && error.trim()) {
        return error.trim()
      }
      const direct = (parsed.message || parsed.msg || '').trim()
      if (direct) {
        return direct
      }
    } catch {
      // 不是 JSON，继续用原文
    }
  }
  return text
}

`

fs.writeFileSync(p, prefix + body, 'utf8')
console.log('prefix restored, total bytes:', (prefix + body).length)
