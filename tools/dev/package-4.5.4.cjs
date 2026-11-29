const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const adb = 'D:/AndroidToolchain/sdk/platform-tools/adb.exe'
const dump = execFileSync(adb, ['-s', 'WWI7YPJBFQEE7DHY', 'shell', 'dumpsys package com.temeowde.dschat'], { encoding: 'utf8' })
console.log('device:', /versionName=([\w.\-]+)/.exec(dump)?.[1], '/', /versionCode=(\d+)/.exec(dump)?.[1])

const dst = 'C:/Users/zzzy/Desktop/1122/ds-chat-4.5.4'
fs.mkdirSync(dst, { recursive: true })
fs.copyFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/DeepSeek-Chat-4.5.4.apk', dst + '/DS-Chat-4.5.4.apk')
const hash = execFileSync('powershell', ['-NoProfile', '-Command', `(Get-FileHash '${dst}/DS-Chat-4.5.4.apk' -Algorithm SHA256).Hash`], { encoding: 'utf8' }).trim()
console.log('sha256:', hash)

const lines = [
  '',
  '### 2026-11-27 08:5x · 第三方 API 在历史会话里发不出去（修复尝试）',
  '',
  '- 现象：切到 WorkBuddy / 自定义供应商后，只有新对话能发；打开历史会话发送直接报错。',
  '- 排查结论：历史会话会把历史里的附件一起重建成请求块。',
  '  1. 官方通道专用块（只有 file_id 的图片、官方 document 块）在 OpenAI 兼容通道里没有对应表示，`userContent` 里是**直接抛错**（"这个聊天方式只支持图片；文档附件请切换到 DeepSeek 通道"）→ 整条历史会话永远发不出去；',
  '  2. Excel / .doc / .ppt / .xls 这类必须 DeepSeek 解析的历史附件，之前也会抛错阻断整条会话。',
  '- 修复：',
  '  1. `web/src/services/workbuddy/stream.ts`：`userContent` 不再抛错——能内联的文本附件并入正文，发不了的附件跳过并追加一句说明；',
  '  2. `web/src/services/chat/store.ts`：历史里解析不了的老格式附件从该条历史消息里剔除并留说明；**用户当次新发的**同类附件仍然明确报错。',
  '  3. 普通历史文本会话行为不变。',
  '- 验证：`npm run type`（store/stream 无新增错误）、rspack 构建通过；未用真实第三方 Key 端到端验证（需要用户自己的 Key），请让反馈的用户重试历史会话并回报具体报错文案。',
  '- 版本：`4.5.4 / 255`。',
  '',
]
fs.appendFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/COORDINATION-lead.md', lines.join('\n'), 'utf8')
console.log('logged')
