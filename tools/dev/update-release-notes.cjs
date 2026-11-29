const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const PROXY = 'http://127.0.0.1:65533'
const REPO = 'Temeowde/deepseek-chat-android'
const TAG = 'v4.6.20'
const token = process.env.GH_TOKEN
if (!token) throw new Error('GH_TOKEN missing')

const curl = (args) => execFileSync('curl.exe', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })

const relFile = 'tools/dev/_release.json'
curl(['-sS', '-m', '30', '-x', PROXY, '-H', 'User-Agent: Mozilla/5.0', '-H', `Authorization: token ${token}`, '-o', relFile, `https://api.github.com/repos/${REPO}/releases/tags/${TAG}`])
const release = JSON.parse(fs.readFileSync(relFile, 'utf8'))
console.log('release:', release.id, release.tag_name, 'body_len=', (release.body || '').length)

const section = [
  '## 补记：第三方 API / 本地模型 / 附件上传',
  '',
  '- **第三方 / 自定义 API 兼容**：流式解析支持无空行分隔、多行 `data:`、NDJSON、`[DONE]` 各种空白变体；`finish_reason: null` 不再被误判为已结束，回答被掐断会标为截断并出现「继续生成」；网关返回 HTML 错误页、`data: null`、只有思考没有正文、空流都有明确中文提示。',
  '- **错误翻译与重试**：401 / 402 / 413 / 429 / 5xx / 网络失败分别给可行动文案，不再把 DeepSeek 官方的充值/换 Key 链接错挂到第三方供应商；图片不支持、思考参数被拒时自动去掉对应字段重试一次。',
  '- **本地 / 局域网模型**：支持 `http://127.0.0.1`、`10.x`、`192.168.x`、`172.16–31.x` 与空 API Key（Ollama / LM Studio 等），设置页提示「本地服务一般不需要 API Key」。',
  '- **思考过程**：兼容 `reasoning_content` / `reasoning` / `thinking`，第三方通道也能看到思考过程；火山方舟等按厂商修正思考开关。',
  '- **附件上传修复**：上传加超时（图片 90s / 文档 180s）与网络错误自动重试一次；失败原因具体化（Key 无效 / 余额不足 / 上传过慢 / 文件过大 / 限流 / 本地原件读不到），外部条件类错误可重试；0 字节文件与 SVG / ICO / AVIF / BMP / TIFF 等不支持的图片格式在选择阶段拦截；附件未就绪点发送有提示；没 Key 点重试先拦下；修复重试复用失效 file_id；原生文件选择器改用通配类型 + 多选，md/py/java 等文件能选到；增加 largeHeap。',
  '- **设置页 / 数据管理**：自定义 API 与对话数据平铺，导入 / 导出 / 备份 / 删除分栏；API Key 掩码改为圆点、教程改为「如何获取 API Key」；未填 Key 发消息直接跳到 Key 页并提示；WorkBuddy 风险提示改为警示色、积分读取失败自动重试并支持手动重试；深色模式适配新增控件。',
  '- **导出 / 导入**：全部导出先补全官方会话再打包并显示进度；空档案给明确报错；导入显示百分比与错误；导出文件名可读，完成后可直接分享。',
  '- **其他**：「本轮消耗额度」面板打开动画（遮罩淡入 + 底部滑入）。',
  '',
].join('\n')

let body = release.body || ''
if (body.includes('补记：第三方 API / 本地模型 / 附件上传')) {
  console.log('section already present, nothing to do')
} else {
  // 放在「安装」小节之前，保持原有结构
  const marker = '## 安装'
  body = body.includes(marker) ? body.replace(marker, section + marker) : body + '\n' + section
}

const patchFile = 'tools/dev/_release_patch.json'
fs.writeFileSync(patchFile, JSON.stringify({ body }), 'utf8')
curl(['-sS', '-m', '30', '-x', PROXY, '-X', 'PATCH', '-H', 'User-Agent: Mozilla/5.0', '-H', `Authorization: token ${token}`, '-H', 'Content-Type: application/json; charset=utf-8', '--data-binary', '@' + patchFile, '-o', 'tools/dev/_release_updated.json', `https://api.github.com/repos/${REPO}/releases/${release.id}`])

const updated = JSON.parse(fs.readFileSync('tools/dev/_release_updated.json', 'utf8'))
if (updated.message) {
  console.log('PATCH failed:', updated.message)
  process.exit(1)
}
console.log('updated body_len=', updated.body.length, 'has_section=', updated.body.includes('补记：第三方 API / 本地模型 / 附件上传'))
console.log('html_url=', updated.html_url)
