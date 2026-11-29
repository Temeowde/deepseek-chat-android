const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const ROOT = 'C:/Users/zzzy/Desktop/1121/ds-merged'
const dst = 'C:/Users/zzzy/Desktop/1122/ds-chat-4.6.12'
fs.mkdirSync(dst, { recursive: true })
fs.copyFileSync(ROOT + '/DeepSeek-Chat-4.6.12.apk', dst + '/DS-Chat-4.6.12.apk')
const hash = execFileSync(
  'powershell',
  ['-NoProfile', '-Command', `(Get-FileHash '${dst}/DS-Chat-4.6.12.apk' -Algorithm SHA256).Hash`],
  { encoding: 'utf8' }
).trim()
console.log('sha256:', hash)

const lines = [
  '',
  '### 2026-11-28 16:0x · 附件上传失败：三代理排查 + 修复（4.6.12 / 285）',
  '',
  '子代理：`upload-audit-web`（网页上传管线静态审计）、`upload-audit-native`（原生选择器/WebView/网络层）、`upload-repro`（真机 CDP+本地 mock 复现）。',
  '',
  '上传失败原因（穷举，详见各代理报告）：',
  '- 传输层：单次直传无超时、无自动重试，弱网/切网/代理/VPN 直接失败；上传队列可能被永久卡死。',
  '- 错误吞并：401/402/408/413/429/400 的真实原因全部显示为「上传失败」，且多数不给重试（改 Key/充值后仍传不上去）。',
  '- 服务端配额：deleteFile 从未调用、上传不设过期 → 长期用户文件数/存储达上限后全部上传失败。',
  '- 类型/来源：白名单含服务端不收的图片格式；0 字节文件；MIME 缺失导致分流错误。',
  '- 重试/生命周期：verifiedImages 先标记后验证导致重试复用坏 serverId；刷新/非最后一条消息没有重试入口；上传失败后点发送静默无响应；无 Key 点重试仍发请求。',
  '- 原生：WebView 选择器 accept 近千扩展名被截断成几十个 MIME（md/py/java 等选不到）；content:// 来源不可重读；相机静默失败；无 onRenderProcessGone/onReceivedError/onConsoleMessage 可观测。',
  '',
  '本轮修复：',
  '1. 上传超时（图片 90s/文档 180s）+ 网络/限流/5xx 自动重试一次；图片压缩 20s 超时回退原图。',
  '2. 错误文案具体化：401 Key 无效、402 余额不足、408 上传超时、413 文件太大、429 限流、本地存储读取失败；外部条件类错误现在都给重试入口（413 除外）。',
  '3. 修复 P0 回归（本过程中一次改动引入 readLocalFile 自递归，已修）：现在附件读取恢复正常。',
  '4. verifiedImages 失败不再标记（重试不再复用坏 serverId）；重传 ApiError 直接上抛。',
  '5. 0 字节文件、SVG/ICO/AVIF/BMP/TIFF 在选择阶段拦截（按扩展名，不依赖 MIME）。',
  '6. 附件未就绪点发送给 toast；无 Key 点重试先拦截且不发请求。',
  '7. 原生文件选择器改用通配类型 + 多选候选链（顺序：OPEN_DOCUMENT */* → application/* → text/* → GET_CONTENT */*），避免 accept 截断；manifest 加 largeHeap。',
  '',
  '验证（真机，真实原生网络 + PC mock + adb reverse）：4.6.12 前端 9/9 通过 —— 图片确实进入请求体、文本附件内容正确、0 字节/BMP/SVG 拦截、假 Key 401 显示具体原因且只请求 1 次、无 Key 重试不发请求、上传中发送有提示、413 文案正确。',
  '',
  '已知未修（下版候选）：服务端文件永远不清理导致配额耗尽；刷新/非最后一条消息的上传失败无重试入口；图片上传仍不带 purpose（契约风险）；validateFiles 整批原子（一个不合格整批不加）；配额 toast 依赖服务端英文正则；老 WebView(<98) 超时映射回落「上传失败」。',
  '',
  '⚠ 事故记录：16:00 左右本机 IndexedDB 会话数从 743 降到 49（files 仅 1 条），另发现 16:00:37 的 117MB 全量备份（/sdcard/DS-Chat/deepseek_data-2026-11-28-160037.zip），疑似并行会话做删除/导入测试造成；本次上传相关测试未执行「删除全部」。建议从该备份恢复用户历史。',
  '',
  '版本：`4.6.12 / 285`；安装包 `1122/ds-chat-4.6.12/DS-Chat-4.6.12.apk`，sha256 `' + hash + '`。',
  '',
]
fs.appendFileSync(ROOT + '/COORDINATION-lead.md', lines.join('\n'), 'utf8')
console.log('logged')
