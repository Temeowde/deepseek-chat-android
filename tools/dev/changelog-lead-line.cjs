const fs = require('node:fs')
const path = 'C:/Users/zzzy/Desktop/1121/ds-merged/CHANGELOG.md'
let text = fs.readFileSync(path, 'utf8')
const eol = text.includes('\r\n') ? '\r\n' : '\n'

const anchor = '- 单测：context.test.mjs 20/20、usage-cost.test.mjs 9/9 PASS。'
if (!text.includes(anchor)) {
  throw new Error('anchor not found')
}

const section = [
  '',
  '### 第三方 / 自定义 API、本地模型与附件上传修复（lead 线，代码已并入本版本）',
  '',
  '- **第三方 / 自定义 API 兼容**：流式解析支持无空行分隔、多行 `data:`、NDJSON、`text/plain` 或不带 Content-Type、`[DONE]` 各种大小写与空白变体；`finish_reason: null` 不再被误判为已结束，流被干净掐断时标为长度截断并出现「继续生成」；网关返回 HTML 错误页、`data: null`、只有思考没有正文、空流等情况都给出明确中文提示；',
  '- **错误翻译与重试**：401 / 402 / 403 / 404 / 413 / 429 / 5xx / 网络失败分别给可行动文案，不再把 DeepSeek 官方的「去充值 / 换 Key」链接错挂到第三方供应商上；图片不支持、思考开关参数被拒时自动去掉对应字段重试一次，并弹一次提示；',
  '- **本地 / 局域网模型**：支持 `http://127.0.0.1`、`10.x`、`192.168.x`、`172.16–31.x` 等内网地址和空 API Key（Ollama / LM Studio 等），设置页显示「本地/局域网服务一般不需要 API Key，可直接保存使用」；应用层仍只允许纯 IPv4 内网地址走明文 http；',
  '- **思考过程**：兼容 `reasoning_content` / `reasoning` / `thinking` 字段，第三方通道也能看到思考过程；火山方舟等厂商的思考开关参数按厂商修正；',
  '- **附件上传**：上传增加超时（图片 90s / 文档 180s）与网络类错误自动重试一次，图片压缩 20s 超时回退原图；失败原因改为具体文案（Key 无效 / 余额不足 / 上传过慢 / 文件过大 / 限流 / 本地原件读不到），外部条件类错误提供重试入口；',
  '- **上传前置校验**：0 字节文件、SVG / ICO / AVIF / BMP / TIFF 等不支持的图片格式在选择阶段就提示；附件还在上传或有失败时点发送会提示，不再毫无反应；没 Key 点重试会先拦下、不再发出必然 401 的请求；',
  '- **上传稳定性**：修复历史图片体检失败后重试仍复用失效 file_id、读不到本地原件时整条消息失败等边界问题；原生文件选择器改用通配类型 + 多选候选链，解决 accept 近千扩展名被系统截断、md/py/java 等文件选不到的问题；manifest 增加 largeHeap 降低大文件上传被回收概率；',
  '- **设置页 / 数据管理**：自定义 API 与对话数据平铺，导入 / 导出 / 备份 / 删除分栏；备份页「查看全部」加展开动画；API Key 掩码改为圆点、教程改为「如何获取 API Key」；未填 Key 发消息直接跳到 DeepSeek Key 页并提示；WorkBuddy 风险提示改为警示色、积分读取失败自动重试并可手动重试；深色模式适配设置页新增控件；',
  '- **导出 / 导入**：全部导出时先补全官方会话再打包并显示进度；空档案给明确报错；导入显示百分比与错误；导出文件名可读、完成后可直接分享；',
  '- **其他**：「本轮消耗额度」面板打开动画（遮罩淡入 + 底部滑入）；第三方通道历史会话附件不再因不支持的格式让整条消息发不出去。',
  '- 验证：真机 + 本地 mock 端到端 9/9（上传错误映射、自动重试、明文 http、无空行 SSE、多行 data、非流式 JSON、HTML 错误页、截断继续生成）；第三方通道对抗审查多轮，无 P0。',
  '',
].join(eol)

text = text.replace(anchor, anchor + section)
fs.writeFileSync(path, text, 'utf8')
console.log('changelog section inserted')
