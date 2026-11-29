# 附件上传失败 —— 真机复现与 4.6.8+ 上传修复验证报告

设备：`WWI7YPJBFQEE7DHY`（RMX3560 / Android 14 / WebView 150.0.7871.181）
包名：`com.temeowde.dschat`　入口：CDP `adb forward tcp:10300 localabstract:webview_devtools_remote_<pid>` → `Runtime.evaluate`
工具脚本与证据：`tools/dev/verify-upload/`（未 build、未装包、未改业务代码、未 git）

## 0. 版本漂移（重要）

任务下发时预期 4.5.17 / 272，但**测试期间设备被反复重装**（非本次会话所为，应为并行构建/发版流程）：

| 观察时间 | 实际安装版本 | 说明 |
|---|---|---|
| 15:14 | 4.6.3 / 276 | 任务开始时 |
| 15:18:26 | 4.6.4 / 277 | 装包导致 App 重启 |
| 15:30:25 | 4.6.6 / 279 | 装包导致 CDP 中断（一次测试被打断） |
| 15:37 前后 | 4.6.7 | — |
| 15:39:25 | 4.6.8 / 281 | lead 消息所指版本 |
| **15:47:22（最终）** | **4.6.10 / 283** | 复验期间再次装包；本报告“修复验证”结论以 4.6.10 为准 |

APK SHA256 均已与仓库同版本 APK 对比一致（4.6.3 时逐字节一致；后续版本装包即重启 App）。
**结论按版本标注**：A–H 主要结论在 4.6.10 上重跑；少数项目标注为 4.6.8 上结果。

## 1. 结论速览（4.6.10 / 283）

| 用例 | 结果 | 关键证据 |
|---|---|---|
| A 假 Key 上传（真 401） | ✅ 通过 | 卡片可见文案「API Key 无效或已过期，请到设置里更换后重试」；有重试图标；`/anthropic/v1/files` 请求 **2 次**（401、401，自动重试一次），耗时约 2.4s |
| B 网络类错误自动重试 | ✅ 通过 | 劫持 `window.fetch`：第 1 次 `/files` 本地 `reject(TypeError)`，第 2 次放行 → fetch 调用 2 次、真实网络请求 1 次、最终卡片仍为 Key 无效错误 |
| C 0 字节文件 | ✅ 通过 | DataTransfer 注入 0 字节 PNG → toast「这个文件是空的（0 字节），换一个文件」；无卡片；0 次上传请求 |
| D SVG 图片 | ✅ 通过 | toast「这种图片格式不支持（如 SVG/ICO/AVIF），请另存为 JPG/PNG 再上传」；无卡片；0 次上传 |
| E 上传未完成点发送 | ✅ 通过 | 上传中（spinner）点发送 → toast「还有附件没上传完成或上传失败，等它传完或删掉再发送」；`/messages` 请求 0 次，卡片保留 |
| F 无 Key 点重试 | ✅ 通过 | 设置→数据管理→自定义 API→删除 Key（不刷新，失败卡片仍在）→ 点重试 → toast「附件/识图需要 DeepSeek API Key，请到设置 → 数据管理填写。」；`/files` 请求数 2→2 **未增加**；卡片保持失败态 |
| G 回归：自定义供应商图片内联 | ❌ **失败（新引入严重回归）** | 不报错但图片**没有进入请求**：mock 收到的 user content = `"VR 回归自定义内联图片\n\n[较早的 1 张图片已省略]"`，`hasImagePart=false`，bodyLen=167。根因见 §2 |
| H 边界（4.6.10） | ✅ 通过 | 0 字节真实文件→「这个文件是空的（0 字节），换一个文件」；65MB→「单个文件大小超过限制（64MB）…」；无扩展名→「上传的文件包含暂未支持的文件格式…」；超长中文+emoji 文件名正常显示且 401→Key 错误+重试（2 次）；30MB 非法 PNG 客户端放行（≤64MB），合成 401→Key 错误+重试（2 次） |
| 文案矩阵（合成响应，4.6.10） | ✅ 通过 | 401→Key 无效；402→「账户余额不足…」；408→「上传超时/太慢…」；413→「文件太大…」；429→「上传太频繁被限流…」；503→「服务器繁忙」；400 解析失败→「解析失败」（不可重试，1 次请求）；400 文件数配额→「上传失败」+ toast 配额说明。以上除解析失败外**均有重试图标**，且自动重试导致每个用例拦截 2 次请求 |
| 并发/竞态（4.6.10，合成 503 延迟） | ✅ 通过 | 一次加 10 文件：全部入草稿、按 3 并发排队逐个失败，无卡死；上传中连点两次发送不产生消息（无 `/messages`）；上传中删卡片：卡片消失、无复活、无崩溃；上传中切到别的会话再切回：2 个附件仍在草稿、上传继续并在切回后落为失败态 |
| 静态核对 #6（原生文件选择器） | ⚠️ 仅静态通过 | `src/java/com/temeowde/dschat/AttachmentPicker.java:121-138`：「文件」入口用 `ACTION_OPEN_DOCUMENT/GET_CONTENT` + `setType("*/*")` + `EXTRA_ALLOW_MULTIPLE`，不再用 WebView 的近千扩展名 accept。系统 SAF 选择器无法用 CDP 注入验证 |

## 2. 新发现的高优先级缺陷（4.6.8 引入，4.6.10 仍存在）

`web/src/services/chat/store.ts:1066-1072`：

```ts
/** 本地原件读取：IndexedDB 故障不能再伪装成普通上传失败 */
const readLocalFile = async (file: { id: string; name: string }): Promise<Blob | null> => {
  try {
    return await readLocalFile(file)   // ← 递归调用自己，应为 db.loadFile(file.id)
  } catch {
    throw new StorageReadError(file.name)
  }
}
```

**后果**：任何走 `readLocalFile` 的本地读取都会立刻抛 `StorageReadError`。

已实测到的用户可见后果（4.6.10，真机）：
1. **自定义/WorkBuddy 通道图片不再内联**：`toInlineImage()` catch 后返回 null → 图片被静默降级为文字占位 `[较早的 N 张图片已省略]`，**用户没有报错提示，模型看不到图**（用例 G）。这也可解释“为什么以前能发图、现在发出去模型说没收到图”。
2. **“读不到本地原件（可能已被清理），请重新选择这个文件”会误报**：`ensureServerId()` 对带 `serverId` 的历史图片做尺寸体检时，`readLocalFile` 抛 `StorageReadError`，会被原样向上抛（`if (error instanceof StorageReadError) throw error`），本该正常的重发/编辑消息可能直接失败。
3. 同函数也用于 `toInlineText()` / `toInlineDocument()`：文本/PDF/Word 附件在“内存里没有原件”（如刷新后补发、历史附件重发）时会读不到 → 被当解析失败或静默丢弃。

建议：把递归调用改为 `return await db.loadFile(file.id)`（或抽一个真正的读取函数），并在 4.6.10 修复后复测 G、PDF/DOCX 本地解析与历史附件重发。
> 4.6.7 上另观察到 PDF 本地解析 100% 失败（Chrome 生成的真实文本层 PDF 也失败，UI：“vr-print.pdf 没能读取出文字（可能是扫描件、加密文件或体积过大）”；DOCX 正常），属独立问题（pdf.js worker 集成），待 readLocalFile 修复后再复测。

## 3. 旧版本对照：修复前的“上传失败”信息丢失（4.6.4 / 277）

在 4.6.4 上用合成响应逐状态验证（客户端代码路径真实）：

| 服务端真实状态 | 4.6.4 用户看到 | 4.6.10 用户看到 |
|---|---|---|
| 401 鉴权失败 | 仅「上传失败」，图片卡片**无任何可见文字**（只有 aria-label/长按标题），无重试 | 「API Key 无效或已过期…」+ 重试 |
| 402 余额不足 | 仅「上传失败」，无重试 | 「账户余额不足…」+ 重试 |
| 413 文件太大 | 仅「上传失败」，无重试 | 「文件太大…」+ 重试 |
| 429 限流 | 「上传失败」+ 重试（无原因） | 「上传太频繁被限流…」+ 重试 |
| 503 服务繁忙 | 「服务器繁忙」+ 重试 | 「服务器繁忙」+ 重试 |
| 400 解析失败 | 「解析失败」（不可重试） | 「解析失败」（不可重试） |
| 400 配额上限 | 「上传失败」+ toast（不变） | 「上传失败」+ toast（不变） |

即：**lead 的第 1 条修复在 4.6.10 上已生效**（真实 401 也验证通过，2 次请求：首次 + 自动重试）。
另外 4.6.4 上 0 字节文件、SVG 会被接受并进入上传队列（0 字节 PNG 实际发出 `/files` 请求后被合成 401 拦下）；4.6.10 已在选择阶段拦截（用例 C/D/H1）。

## 4. 复现方式（可重复）

- 页面内注入附件：优先 `DOM.getDocument` + `DOM.querySelectorAll('input[type=file]')` + `DOM.setFileInputFiles`（设备路径需先 `adb push` 到 `/sdcard/Download/`），再 `dispatchEvent(new Event('change',{bubbles:true}))`；0 字节/SVG 这类同时用页面内 `DataTransfer`+`File` 构造（两种方式均可行，WebView 150 支持 `DOM.setFileInputFiles`）。
- Key 状态：`window.DeepSeekAndroid.setApiKey('sk-invalid-upload-test')` / `clearApiKey()` 后 reload（settings store 只在启动时读 Key）；测完 `setApiKey(真实Key)` 还原，并用 SHA-256 校验一致。**未修改、未打印真实 Key**。
- 网络可控故障：`Network.emulateNetworkConditions({offline:true})`、页面内 `window.fetch` 包装（reject/hang）、`Fetch.enable`+`Fetch.fulfillRequest` 合成 401/402/408/413/429/503（只替换服务端响应，前端 fetch/错误分类/渲染全为真代码）。
- 自定义通道：本机 Node mock（`127.0.0.1:11434` + `adb reverse`）+ 原生 `CustomAndroid.saveConfig`，无真实外网请求。

## 5. 无法在真机验证的部分

1. **真 Key 成功上传/发送**：未获用户授权，未用设备上的真实 Key 向真实账号发消息（仅验证假 Key 401 与自定义 mock 通道）。故“成功态卡片/发送后历史”在 4.6.8+ 未重验。
2. **系统文件选择器（SAF）**：CDP 无法点选系统 UI，改动 #6 只能静态核对 Java 源码（见上表）。
3. **客户端上传超时（图片 90s / 文档 180s）**：未等 90s+ 实测；仅用合成 408 验证“超时/太慢”文案与重试。超时触发路径（AbortController TimeoutError）未端到端验证。
4. **真实 503/429/402/413 服务端响应**：仅合成，未制造真实上游错误。
5. **PDF/DOCX 本地解析现状（4.6.10）**：被 §2 的 readLocalFile 缺陷干扰，未得出干净结论（4.6.7 上 PDF 失败、DOCX 成功）。
6. **10 文件排队耗时**：合成 503+自动重试下每批 3 个约 4s，10 个约 15s，仅观察 12s（未等到全部结束），但无卡死、无消息误发。

## 6. 现场恢复确认

| 项目 | 结果 |
|---|---|
| 版本 | 4.6.10 / 283（以设备实际为准；未由本会话装包） |
| provider | `deepseek`（native pref + localStorage + `chatDisplayPrefs` 一致） |
| apiKey | 原生 Keystore 已还原为真实 Key（长度 35，SHA-256 与测试前一致；`keyLen=35`） |
| 自定义供应商 | `CustomAndroid.getConfig()` = `{}`，已 clear |
| 测试会话 | 0（会话总数 743 = 基线；`VR` 标题 0 个；含失败空标题会话已按 IndexedDB 精确删除） |
| 设备夹具 | `/sdcard/Download/vr-fixtures` 已删除 |
| adb | forward 10300 / reverse 11434 已移除；mock 进程已停止 |
| 页面 | App 停在首页（欢迎页），无遗留设置/导出/侧栏浮层 |

## 7. 证据文件

- `fix-4610-result.json`：4.6.10 上 A/B/C/D/E + H4/H5 + 文案矩阵（主要证据）
- `fix-468b-result.json`：4.6.10 上 F（无 Key 重试）、H1–H3 toast、G 回归失败证据、清理记录
- `fix-468-result.json`：4.6.8 上首轮 A–E/矩阵/H4–H5
- `s6-4610-result.json`：4.6.10 并发/竞态（10 文件、连点发送、上传中删卡、切会话）
- `s12-result.json` / `s2b-result.json` / `s2c-s5-result.json`：4.6.3–4.6.4 上“上传失败”信息丢失、真实 401、边界文件原始证据
- `s3-s4-result.json` / `s4b-result.json` / `s4c-result.json` / `s4d-diagnose.json`：4.6.6–4.6.7 自定义通道图片内联、PDF/DOCX/TXT、PDF 失败诊断
- `s8-result.json`：刷新后历史附件显示、导入历史会话附件（仅 serverId 无本地原件）不渲染
- `logcat-s2b.txt`：4.6.4 假 Key 401 前后 logcat（过滤 upload/fetch/net:: /CORS/cleartext/ERR_ 结果为空——WebView fetch 失败在 logcat 无相关行）
- `screenshots/`：A3（4.6.10 假 Key 卡片）、F2（无 Key 重试 toast）、G2（自定义内联回归）、s6-*、s2b-* 等
- 脚本：`vu-lib.mjs`（CDP/adb/注入/读卡片工具）、`vu-fix-4610.mjs`、`vu-fix-468b.mjs`、`vu-fix-468.mjs`、`vu-s6-4610.mjs`、`vu-fixtures.mjs`（夹具生成）、`vu-mock.mjs`（自定义通道 mock）

## 8. 4.6.11 / 284 P0 复验（readLocalFile 修复后冒烟，全部通过）

设备已确认 **4.6.11 / versionCode 284**（lastUpdateTime 2026-11-28 15:52:44）。源码 `web/src/services/chat/store.ts:1066-1072` 的 `readLocalFile` 已改为 `(await db.loadFile(file.id)) ?? null`，不再自递归。
方法：custom provider → 本机 mock `127.0.0.1:11340/v1`（adb reverse），直接检查 mock 收到的请求体。

| 用例 | 通过 | 证据 |
|---|---|---|
| **P0 图片真的读到并发出** | ✅ | mock 请求体 `content` 数组含 `{"type":"image_url","image_url":{"url":"data:image/png;base64,..."}}`，`imagePartCount=1`、`imageBase64Len=290`、`bodyLen=505`；界面正常显示 `MOCK-REPLY 1` |
| 文本附件 HELLO-TXT-123 | ✅ | mock 请求体含 `【文件：a.txt】\n\nHELLO-TXT-123\n第二行：…`；界面正常出字 |
| 0 字节文件 | ✅ | toast「这个文件是空的（0 字节），换一个文件」；无卡片、无上传 |
| SVG 图片 | ✅ | toast「这种图片格式不支持（如 SVG/ICO/AVIF），请另存为 JPG/PNG 再上传」；无卡片 |
| 假 Key 真 401 | ✅ | 卡片「API Key 无效或已过期，请到设置里更换后重试」+ 重试图标；`/anthropic/v1/files` 请求 **1 次**（status 401），**不再自动重试** |
| 无 Key 点重试 | ✅ | 设置页删除 Key 后点重试 → toast「附件/识图需要 DeepSeek API Key，请到设置 → 数据管理填写。」；`/files` 请求数 1→1 未增加；失败卡片保留 |
| 上传中点发送 | ✅ | fetch 挂起拦截 `/files` 后点发送 → toast「还有附件没上传完成或上传失败，等它传完或删掉再发送」；卡片保持上传中；无消息发出 |
| 413 文案映射 | ✅ | `window.fetch` 对 `/files` 返回 413 JSON → 卡片「文件太大，换小一点的文件或先压缩再上传」，有重试图标，仅 1 次请求 |

现场恢复（4.6.11）：provider=`deepseek`、apiKey 长度 35（SHA-256 与测试前一致）、`CustomAndroid.getConfig()={}`、会话 743（= 基线，VR 测试会话 0）、设备夹具已删、`adb reverse --remove-all`、mock 已停、页面停在首页。
证据：`smoke-4611-result.json`、`screenshots/P0-image-4611.png`、`TXT-attach-4611.png`、`fakekey-4611.png`、`nokey-retry-4611.png`、`413-map-4611.png`。
无法验证：真 Key 成功上传（未授权）、系统 SAF 选择器点选、真实上游 413（用本地 Response 注入模拟）、90s/180s 客户端超时实测。

## 9. 4.6.12 / 285 冒烟重跑（按实际安装包；9/9 通过，1 处文案与发版号需核对）

**设备版本实际情况**：`dumpsys` 显示 **4.6.11 / versionCode 284**（lastUpdateTime 2026-11-28 15:59:12），并非 lead 所说的 4.6.12 / 285。
- 设备 `base.apk` SHA256 = `851a7045…e7fc41`，与仓库 `DeepSeek-Chat-4.6.11.apk`（15:58:46 构建）逐字节一致；仓库 `DeepSeek-Chat-4.6.12.apk`（15:58:03）SHA256 = `45507ff5…d2f46`，**未安装到设备**。
- 但该 4.6.11 APK 内的 web bundle `assets/chat/static/js/main.38a86738.js` SHA256 = `b483617d…a7a47`，与仓库 `web/dist` 当前 main 一致（含 4.6.12 的“不支持图片按扩展名拦截”改动）。即：**本轮冒烟实际验证的是带 4.6.12 前端改动的包，只是组件版本号仍是 4.6.11/284**。
- 结论据此按“4.6.12 前端改动”记录；发版流水线请确认 4.6.12 APK 为何未落到设备（15:59:12 又装回了 4.6.11）。

方法：同 4.6.11 冒烟，custom provider → mock `127.0.0.1:11340/v1`。

| 用例 | 通过 | 证据（2026-11-28 16:0x 运行） |
|---|---|---|
| P0 图片真的发出 | ✅ | mock 请求体含 `image_url`（`data:image/png;base64,…`），`imagePartCount=1`、`imageBase64Len=290`、`bodyLen=505`；界面出 `MOCK-REPLY 1` |
| 文本附件 | ✅ | mock 请求体含 `【文件：a.txt】\n\nHELLO-TXT-123…`；正常出字 |
| 0 字节 | ✅ | toast「这个文件是空的（0 字节），换一个文件」；无卡片、无上传 |
| SVG | ✅ | toast「这种图片格式不支持（如 SVG/ICO/AVIF），请另存为 JPG/PNG 再上传」；无上传 |
| BMP（新增） | ✅ 拦截生效 / ⚠️ 文案不符 | `.bmp` 被前端直接拦下，toast 同「这种图片格式不支持…」，无卡片、0 次上传；**但文案仍是“如 SVG/ICO/AVIF”，没有 BMP/TIFF**（仓库 `web/src/i18n/zh.ts:209` 也未改），与“文案补 BMP/TIFF”不符，请核对是否漏提交/漏打包 |
| MIME 无关性（补测 4 例） | ✅ | `.svg/.bmp/.tiff` 分别用 `application/octet-stream`、`text/plain` 作为 MIME 注入，全部仍被按扩展名拦截、0 次上传 → 拦截不再依赖 MIME |
| 假 Key 401 | ✅ | 卡片「API Key 无效或已过期，请到设置里更换后重试」+ 重试图标；`/anthropic/v1/files` **1 次**（401，无自动重试） |
| 无 Key 点重试 | ✅ | 设置页删 Key 后点重试 → toast「附件/识图需要 DeepSeek API Key，请到设置 → 数据管理填写。」；`/files` 请求数 1→1 未增加 |
| 上传中点发送 | ✅ | fetch 挂起 `/files` 后点发送 → toast「还有附件没上传完成或上传失败，等它传完或删掉再发送」；无消息发出 |
| 413 文案 | ✅ | 注入 413 JSON → 卡片「文件太大，换小一点的文件或先压缩再上传」+ 重试图标，1 次请求 |

现场恢复：
- provider=`deepseek`；apiKey 长度 35（SHA-256 与测试前一致，原始 Key 已还原）；`CustomAndroid.getConfig()={}`；页面首页；设备夹具已删；`adb reverse --remove-all`；mock 已停；本会话测试会话 0 条（已核对标题）。
- ⚠️ 并行任务数据变动（非本任务所为）：本会话冒烟清理时会话总数 743（16:05），随后观察到 IndexedDB 会话数变为 0，再回升到 49 并稳定（16:14 复查）；同期 `/sdcard/DS-Chat/` 出现 16:00:37 的 117MB 备份。我的测试脚本只按 id/标题精确删除本任务会话，未做「删除全部」；请与并行运行的其他验证任务确认设备数据状态。

证据：`smoke-4612-result.json`、`mime-4612-result.json`、`screenshots/P0-image-4611.png` 等（4.6.12 前端与 4.6.11 冒烟截图同套）。
