# 运行时验证报告：自定义 OpenAI 兼容通道容错改造（真实 WebView / CDP）

- 设备：`WWI7YPJBFQEE7DHY`
- 包名：`com.temeowde.dschat`，版本 **4.5.9（versionCode 264）**（`dumpsys package` 确认）
- 页面：`file:///android_asset/chat/index.html`，加载脚本 `static/js/main.9c4ea2cd.js`，与仓库 `web/dist/static/js/main.9c4ea2cd.js` 同名；该 bundle 内含本次改造的错误翻译 / 去图重试 / 空流守卫字符串。
- 版本一致性证据（只读拉取，未安装/未构建）：
  - 设备 `/data/app/.../base.apk` 的 SHA256 = `34D5729AE0A75F8E239722CECBCBBF76895F883AEB7FDB602485C67FA1D2E906`，与仓库 `DeepSeek-Chat-4.5.9.apk` **完全相同**；
  - APK 内 `assets/chat/static/js/main.9c4ea2cd.js` 的 SHA256 = `7BFE720FEE105733A832CF8CB19FA21DC1DA28941338D141F65FC90F34ACE3EE`，与仓库 `web/dist` 同名文件**完全相同**；
  - APK 的 classes*.dex 里能找到 `emitJsonReply`、`emitSyntheticChunk`、`该供应商返回了无法识别的内容`、`CustomProviderBridge` 等原生改造代码字符串。
  - 结论：本次用于静态对照的源码就是设备实际安装的版本。
- 接入：`adb forward tcp:10200 localabstract:webview_devtools_remote_<pid>` + CDP `Runtime.evaluate`。
- 注入方式：页面里用 JS 覆盖 `window.CustomAndroid`（假桥，`baseUrl=https://fake.local/v1`、`model=fake-model`、`hasKey=true`），聊天事件经真实前端桥 `window.__customBridgeDeliver` 回灌，由真实前端 `web/src/services/custom/{bridge,stream}.ts` 消费。**全程未发起任何真实网络请求**；原生自定义配置没有被写入假地址（假桥仅在页面内存，reload 即消失）。
- 状态隔离：每个用例前 `Page.reload` 重置模块状态并重新注入假桥；用例 2 与用例 7 需要「会话已有标题」才会走到空流守卫，因此在这两个用例内先用一条普通消息预热标题，再用同一会话第二条消息做测试（同一用例内两次发送，其它用例之间均 reload）。

## 结果表

| 用例 | 结果 | 关键证据 |
|---|---|---|
| 1 正常流式（2 个 delta chunk） | 通过 | chat 调用 1 次；界面 `ds-assistant-message-main-content` = **「你好，世界」** |
| 2 非流式 JSON（chunk.data 为 `choices[0].message.content`） | 前端不识别（限制，非 bug） | chat 1 次；「完整回答」**没有**显示；界面出现空内容错误「供应商没有返回任何内容…」。原生 `emitJsonReply`（CustomProvider.java 218-258）已把它转成 delta 形状，生产环境不会走到这里 |
| 3 NDJSON 行 | 通过（前端侧等效） | chat 1 次；界面 = **「NDJSON 第一行，第二行」**。原生把每行 JSON 包成 `{type:'chunk',data:line}` 的静态证据：CustomProvider.java 319-347；原生 HTTP 分支本次无法动态执行（见无法验证项） |
| 4 401 友好报错 | 通过 | chat 1 次；界面 = **「API Key 无效或没有权限（HTTP 401）：Invalid API key」**，未显示原始 JSON |
| 5 429 自动重试 | 通过 | chat **2** 次，两次间隔 **1263 ms**（代码 `delay(1200)` + 调度开销）；界面最终 = **「重试后成功」** |
| 6 图片拒绝去图重试 | 通过 | chat 2 次；第 1 次 body **含 image_url**（出现 2 次：`type` + `image_url` 键），第 2 次 body **不含 image_url**（0 次）；界面 = **「去掉图片后成功」**。两次间隔约 69 ms（去图重试无 1.2s 延迟） |
| 7 空流（只有 done） | 通过（有前提，见边界） | chat 1 次；界面 = **「供应商没有返回任何内容（可能不兼容流式接口，或模型被限流），请换一个模型或稍后重试」**，不是空白。**前提：会话已有标题（非新会话首条消息）** |
| 8 HTML 错误页 | 通过 | chat 1 次；界面 = **「供应商返回了网页错误页，通常是网关/防火墙拦截或地址填错：&lt;html&gt;…502 Bad Gateway…」** |

## 补充观察（不计入 8 个必测用例）

| 观察项 | 结果 | 证据 |
|---|---|---|
| 401 按原生真实报文形态（`message` 只放响应体、无 `HTTP 401：` 前缀，body=`{"error":{"message":"Authentication failed"}}`） | **未通过（边界缺陷）** | 界面原样显示 **「Authentication failed」**，没有翻译成「API Key 无效…」。原因链：原生 `CustomProvider.chat` 非 2xx 时 `deliverError(status, clip(body))` 不带 HTTP 前缀（CustomProvider.java 298-302）；前端 `friendlyError` 只从 `message` 文本里找状态码，**没有使用事件里的 `status` 字段**（stream.ts 76-109）。必测用例 4 之所以通过，是因为测试事件里带了 `HTTP 401：` 前缀；若供应商 401 响应体不含 invalid/api key/unauthorized 等关键词，友好提示不会出现 |
| 429 按原生真实报文形态（body=`{"error":{"message":"Rate limit exceeded"}}`） | 通过 | chat 2 次、间隔 1264 ms，最终显示「真实形态重试成功」；`rate limit` 关键词命中限流翻译，翻译文案里带 `HTTP 429` 触发重试 |
| 新会话首条消息空流（此时自动标题请求使 `request.title` 有值） | **未通过（边界）** | chat 1 次；空流守卫条件 `produced.count === 0 && !request.title`（stream.ts 240-248）被跳过：界面没有错误提示，assistant 消息为空白（`lastAssistantText=""`、无 notice、15s 内无复制按钮），即「空白回答」。只有当会话已有标题时（必测用例 7 的做法）才会出现「没有返回任何内容」 |

## 未通过 / 无法验证

1. **原生 HTTPS/SSE/NDJSON 实链路未动态执行**：本机没有可用的第三方 Key，且原生保存配置强制 https，无法让原生真正请求一个可控 SSE 服务。因此用例 3 的「原生把 NDJSON 行变成 chunk 事件」、用例 6 中「原生 400 错误体形态」只有源码静态证据，没有动态回放。前端侧等效路径已动态验证。
2. **必测用例 2 记为限制而非 bug**：前端 `StreamTranslator` 只读 `choices[0].delta`，不读 `choices[0].message`；原生 `emitJsonReply` 已负责转换，用户实际不会遇到。
3. **用例 7 的结论有前提**：新会话首条消息空流仍会得到空白回答（见补充观察），不满足任务里「任何空流都提示错误」的字面期望；已按实际证据记录。
4. **原生桥的 payload 形状**（`{type:'error',status,message}`）来自源码；真机上无法拦截观测原生 `evaluateJavascript` 的具体报文，只能由前端行为反推（与源码一致）。

## 现场恢复

| 项目 | 测试前 | 测试后 |
|---|---|---|
| provider（`chatDisplayPrefs.read('provider')` / `DeepSeekAndroid.getUiOption` / localStorage） | `deepseek` / `deepseek` / `deepseek` | 恢复为 `deepseek`（同上三项均确认） |
| 原生自定义配置（`window.CustomAndroid.getConfig()`） | `{}`（未配置） | 仍为 `{}`（测试只用页面 JS 假桥覆盖，从未调用原生 saveConfig/clear；reload 后原生桥自动回归） |
| 会话 | 741 条 | 各轮共创建 13 条测试会话（用户消息以 `VR-` 开头：主套件/调试 10 条 + 补充用例 2 条 + 边界用例 1 条），已按 IndexedDB 精确删除（sessions + sessionSummaries + 无引用附件），回到 **741 条**，`VR-` 残留 0；最终停在正常首页，无弹窗 |
| 页面 | 首页 / 正常 | 已 reload 回正常首页并截图 `screenshots/final-home.png` |

约束遵守：未修改仓库业务代码、未执行 git/build/安装 APK，只在 `tools/dev/verify-runtime/` 新建验证脚本；未发任何真实外网请求。

## 证据文件

- `vr-run.mjs`：8 个必测用例 + 补充用例的自动化脚本
- `vr-lib.mjs`：CDP 连接封装
- `vr-state.mjs`：只读状态探针
- `vr-cleanup.mjs`：测试会话清理（按 `VR-` 消息标记精确匹配）
- `vr-run-all.log`：8 个必测用例完整输出
- `vr-run-supp.log`：补充用例 4b/5b 输出
- `vr-run-case7b.log`：新会话首条空流边界输出
- `screenshots/final-home.png`：恢复后的设备截图
