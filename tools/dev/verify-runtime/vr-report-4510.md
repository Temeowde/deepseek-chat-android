# 第二轮运行时验证报告：自定义 OpenAI 兼容通道容错改造（4.5.10 / versionCode 265）

- 设备：`WWI7YPJBFQEE7DHY`；包名 `com.temeowde.dschat`，`dumpsys package` 确认 **4.5.10 / 265**；页面加载 `static/js/main.2963d30c.js`。
- 版本一致性（只读拉取，未构建/未安装）：
  - 设备 `/data/app/.../base.apk` SHA256 = `EA72FF3E2605D59C462EA216CF7BF92C3E3958CE87FDFD521AED01D68F095E5B`，与仓库 `DeepSeek-Chat-4.5.10.apk` **完全相同**；
  - APK 内 `assets/chat/static/js/main.2963d30c.js` SHA256 = `F6067402E78EF765366CC5AA106E0E07A728087D83F01AFA125F6783E95EDFEC`，与仓库 `web/dist` 同名文件**完全相同**；bundle 内可检索到 `供应商连接中途断开了`、`供应商没有返回任何内容`、`[已忽略`、`unknown (parameter|field)` 等新逻辑字符串；
  - APK 的 classes*.dex 内可检索到 `handleStreamLine`、`emitStreamLines`、`emitJsonReply`、`emitSyntheticChunk`，说明原生侧改动（含 #8 JSON/纯文本兜底、BOM、finish_reason 透传）已在安装包内。
- 方法：与第一轮相同的 **JS 假桥**（页面内覆盖 `window.CustomAndroid`，`baseUrl=https://fake.local/v1`，事件经真实 `window.__customBridgeDeliver` 回灌给真实前端 `custom/{bridge,stream}.ts` 消费），**不发任何真实网络请求**；每个用例前 `Page.reload`，正常流式 chunk 均按本轮要求带 `finish_reason`。
- 用例 F 需要开启“深度思考”且 baseUrl 命中受支持域名：用 `localStorage['chat-demo:thinking']='true'` + reload 开启，假桥 baseUrl 设为 `https://api.siliconflow.cn/v1`（因此请求体带 `enable_thinking:true`）；测试后已恢复原值。

## 结果表（必测 A–H）

| 用例 | 是否通过 | 关键证据 |
|---|---|---|
| A 正常流式（chunk 带 `finish_reason:"stop"`） | ✅ | chat 1 次；界面 = **「你好，世界」** |
| B 缺 `finish_reason`：出字后直接 done | ✅ | chat 1 次；界面 = 部分正文「前半段回答」+ **「供应商连接中途断开了，这一轮回答可能不完整，请重试」** |
| C 新会话第一条消息空流（只有 done） | ❌ 与期望不符 | chat 1 次；**没有**出现「没有返回任何内容」，实际显示 **「供应商连接中途断开了，这一轮回答可能不完整，请重试」**（不再是空白，但期望文案未命中，见“未通过/无法验证”1） |
| D 401 无 HTTP 前缀（`status:401` + body `{"error":{"message":"Authentication failed"}}`） | ✅ | chat 1 次；界面 = **「API Key 无效或已被删除，请更换后重试」+「更换 API Key」按钮**，未显示原始英文 body（实际走的是系统 401 模板，见“未通过/无法验证”2） |
| E 500 无 HTTP 前缀（`status:500` + `Internal server error`） | ✅ | chat **2** 次，间隔 **1283 ms**；最终界面 = **「服务端重试成功」** |
| F 参数被拒重试（深度思考开） | ✅ | chat 2 次；第 1 次 body 尾部含 **`"enable_thinking":true`**；第 2 次 body **不含** `enable_thinking` / `thinking`；最终界面 = **「参数重试成功」** |
| G 纯图片消息去图重试 | ✅ | chat 2 次；第 1 次 body 含 `image_url`；第 2 次 body **不含** `image_url`，user content 被替换为 **`[已忽略 1 张图片：当前模型不支持图片]`**；最终界面 = **「去图后回答成功」** |
| H1 回归：429 重试 | ✅ | chat 2 次，间隔 **1262 ms**；界面 = **「429 重试成功」** |
| H2 回归：HTML 错误页 | ✅ | chat 1 次；界面 = **「供应商返回了网页错误页，通常是网关/防火墙拦截或地址填错：<html>…502 Bad Gateway…」** |
| H3 回归：已有标题会话空流 | ✅ | chat 1 次（预热会话不计）；界面 = **「供应商连接中途断开了…」**，非空白（本轮新增中断检测后的预期行为） |

## 补充观察（不计入必测）

| 观察项 | 结果 | 关键证据 |
|---|---|---|
| C2 空流但 chunk 带 `finish_reason`（无正文 delta） | ✅ | chat 1 次；界面 = **「供应商没有返回任何内容（可能不兼容流式接口，或模型被限流）…」**。说明「空流守卫」本身生效，但只有“先通过中断检测”的流才能到达它 |
| I 已产出正文后再报 500 → 不重试（改动 #4） | ✅ | chat **1** 次（无第二次）；界面保留部分正文并显示 **「服务器繁忙，请稍后再试」** |
| J 图片错误文案不匹配（`image too large`）→ 不触发去图重试（改动 #5 收紧） | ✅ | chat **1** 次；第 1 次 body 含 `image_url`；界面显示图片数量提示，未发生第二次去图请求 |
| K `status:413` 翻译（改动 #7） | ✅ | chat 1 次；界面 = **「请求体太大（HTTP 413）：Request entity too large。可以新建对话或压缩上下文后再试」** |

## 未通过 / 无法验证

1. **用例 C 未通过（期望「没有返回任何内容」，实际「中途断开」）**：`runOnce` 在收到 `done` 时先检查 `translator.sawFinish()`，没有 `finish_reason` 就抛“中断”错误（stream.ts 256-263），此时才会轮到空流守卫（319-324）。只有 `done`、没有任何 chunk 的流必然没有 `finish_reason`，所以用户看到的是中断提示。**这比第一轮的“空白回答”是明确改进（有错误提示、不再空白），但与任务给的期望文案不一致**；C2 证明空流守卫在“带 finish_reason”的空流下仍能命中。
2. **用例 D 文案与期望字面不同（语义通过）**：错误事件现在把 `status=401` 真正带进了 `ApiError`，界面的 `describeReply` 按状态码走标准 401 模板，显示「API Key 无效或已被删除，请更换后重试」而不是 `friendlyError` 拼出的「API Key 无效或没有权限（HTTP 401）：…」；原始英文 body 未显示。这是状态码透传后 UI 模板优先生效的结果。
3. **用例 E 的中间态 500 翻译文案不可见**：500 是 transient，第一次失败后自动重试成功，用户只看到最终回答；重试发生（2 次调用、间隔 1283ms）已证明“无 HTTP 前缀的 500 也能靠 status 触发重试”。若要看 500 的中文错误文案，需要构造“两次都 500”的场景（未测）。
4. **原生网络链路（真实 HTTPS/SSE/NDJSON、原生 JSON 兜底 #8）未动态执行**：本机无第三方 Key、原生配置强制 https，且约束不允许发真实网络请求；本轮只能给出静态证据（源码 + 安装包 DEX 内含 `handleStreamLine`/`emitStreamLines`/`emitJsonReply`，且 APK 与仓库构建产物哈希一致）。前端侧等效路径（chunk 事件消费、错误翻译、重试）已全部动态验证。
5. **图片纯消息的发送方式说明**：G/J 用“拖入一个 1×1 PNG、不输入文字”的方式构造纯图片消息（真实前端附件链路），已确认第 1 次 body 含 `image_url`，因此该路径有效。

## 现场恢复

| 项目 | 测试前 | 测试后 |
|---|---|---|
| provider（`chatDisplayPrefs.read` / `DeepSeekAndroid.getUiOption` / localStorage） | `deepseek` | 已恢复 `deepseek`（三处均确认） |
| 深度思考（`localStorage['chat-demo:thinking']`） | `false` | 已恢复 `false` |
| 原生自定义配置（`CustomAndroid.getConfig()`） | `{}` | 仍为 `{}`（全程只用页面 JS 假桥，未调用原生 save/clear，reload 后原生桥回归） |
| 会话 | 743 条（本轮开始基线） | 本轮共创建 32 条测试会话（正文以 `VR-` 开头，或附件名 `vr-pixel.png`），已按 IndexedDB 精确删除，回到 **743 条**，`VR-` 残留 0 |
| 页面 | 首页 | 已 reload 回正常首页，截图 `screenshots/final-home-4510.png` |

约束遵守：未修改仓库业务代码、未执行 git/build/安装 APK，只在 `tools/dev/verify-runtime/` 新增验证脚本；未发任何真实外网请求。

## 证据文件

- `vr-run2.mjs`：本轮 A–H 与补充用例自动化脚本（`node vr-run2.mjs`）
- `vr-run2-all.log`：全量运行的完整输出与结果 JSON
- `vr-run2-dei.log`：D/E/I 判定标准修正后的复跑输出
- `vr-cleanup.mjs`：测试会话清理（按 `VR-` 正文或 `vr-pixel.png` 附件精确匹配）
- `screenshots/final-home-4510.png`：恢复后的设备截图
- 第一轮材料仍保留：`vr-report.md`、`vr-run.mjs`、`vr-run-all.log` 等
