const fs = require('node:fs')
const { execFileSync } = require('node:child_process')

const dst = 'C:/Users/zzzy/Desktop/1122/ds-chat-4.5.17'
fs.mkdirSync(dst, { recursive: true })
fs.copyFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/DeepSeek-Chat-4.5.17.apk', dst + '/DS-Chat-4.5.17.apk')
const hash = execFileSync(
  'powershell',
  ['-NoProfile', '-Command', `(Get-FileHash '${dst}/DS-Chat-4.5.17.apk' -Algorithm SHA256).Hash`],
  { encoding: 'utf8' }
).trim()
console.log('sha256:', hash)

const lines = [
  '',
  '### 2026-11-28 14:3x · 第三方 API 第七/八轮：本地供应商 + 端到端真机验证（4.5.17 / 272）',
  '',
  '- 原生 `/CustomProvider.java`：',
  '  · SSE 无空行兼容（pending 已是合法 JSON 就先投递）；多行 data 累积保留；',
  '  · `[DONE]` 变体（大小写/空格/tab）；`finish_reason` 判定改为解析 JSON 并排除 `JSONObject.NULL`（Android 上 null 哨兵 toString="null"，此前 complete 恒 true，截断检测失效）；',
  '  · `text/html` 按 body 判断（先剥 BOM；含 <!doctype/<html 也认），误标 Content-Type 的 JSON/SSE 仍可解析；',
  '  · `isPrivateHost` 重写：仅 localhost/::1/0.0.0.0/纯 IPv4 字面量，拒绝前导零与尾点；scheme 限 http/https；',
  '  · 对外配置新增 `local` 标记。',
  '- `dec2/AndroidManifest.xml`：`usesCleartextTraffic="true"`（本地 http 供应商真正可用；应用层仍由 isPrivateHost 把关）。',
  '- 前端：`ProviderPanel` 本地地址允许空 Key 保存/测模型，并显示「本地服务一般不需要 API Key」；`stream.ts` 的 HTML 清洗只在真 HTML 时剥标签、toast 模块级去重；`bridge.ts` 配置类型加 local。',
  '- 真机端到端（verifier-runtime，真实原生桥 + PC mock + adb reverse）：4.5.16 **9/9 通过**（含明文 http、无空行 SSE、多行 data、非流式 JSON、html、finish/无 finish、空流、500 重试）；4.5.17 **8/8 通过**（finish_reason:null 正常/截断→继续生成、tab [DONE]、BOM WAF 页、私有 IP 前导零/尾点拒绝、本地配置重开显示、两组回归）。',
  '- 已知残留（P2，下版）：数组形态 data:` 不参与「完整 JSON」判定；text/plain 分支仍整段缓冲（无流式、不关连接会等读超时）；被错标 text/html 的 SSE 无流式/无 complete；toast 去重按页面加载而非按会话；全局放开明文属安全面取舍；IPv6 其他写法不识别（fail closed）。',
  '- 未验证：真实云端第三方 Key 的端到端（原生链路已用 mock 验证，云端 Key 需用户提供）。',
  '',
  '版本：`4.5.17 / 272`；安装包 `1122/ds-chat-4.5.17/DS-Chat-4.5.17.apk`。',
  '',
]
fs.appendFileSync('C:/Users/zzzy/Desktop/1121/ds-merged/COORDINATION-lead.md', lines.join('\n'), 'utf8')
console.log('logged')
