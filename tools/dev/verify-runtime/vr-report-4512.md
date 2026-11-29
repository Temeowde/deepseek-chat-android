# 第三轮运行时验证报告（目标版本：4.5.12 / versionCode 267）

> 说明：任务 initially 指定的 4.5.11 / 266 在我准备测试时已被替换为设备上的 4.5.12 / 267；按 lead 确认改为「以设备当时最新版 4.5.12 为唯一目标版本」执行。

## 环境与版本一致性（只读核验）

- 设备 `WWI7YPJBFQEE7DHY`；`dumpsys package` 确认 **4.5.12 / 267**；页面 `file:///android_asset/chat/index.html`，加载 `static/js/main.f473f120.js`。
- 设备 base.apk SHA256 = `CBD90ED15E95BFC49F24BAB25AC0E1D92CE197FCA74CBC3D767254359C8FE49B`，与仓库 `DeepSeek-Chat-4.5.12.apk` **完全相同**。
- APK 内 `assets/chat/static/js/main.f473f120.js` SHA256 = `3425781758DF0CACC92B7A47DCD95CB0215CC4EFB73E12F3372AF6BC2493FC1C`，与仓库 `web/dist/static/js/main.f473f120.js` 的哈希一致。
- 该 bundle 内含本轮新逻辑：`模型只返回了思考过程`、`供应商没有返回任何内容`、`unknown variant…image` 正则；**不含**上一轮的 `供应商连接中途断开了`（sawFinish 硬错误已删）。
- 方法：与前两轮相同的 JS 假桥（页面内覆盖 `window.CustomAndroid`，事件经真实 `__customBridgeDeliver` 回灌），**不发任何真实网络请求**；每用例前 reload；正常 chunk 带 `finish_reason`；F/B2 用 `localStorage['chat-demo:thinking']='true'` + reload 开启思考；测后恢复。

## 结果表（16/16 通过）

| 用例 | 通过 | 关键证据（chat 次数 / body 字段 / 界面文字 / 官方链接） |
|---|---|---|
| A 正常流式 + finish_reason | ✅ | chat 1；界面「你好，世界」；无错误、无官方链接 |
| B 出正文后无 finish_reason | ✅ | chat 1；界面「正常收尾回答」；**无任何报错**（旧版中断错误已消失） |
| B2 只有 thinking chunk | ✅ | chat 1；界面「模型只返回了思考过程，没有正文回答，请重试或换一个模型」 |
| C 新会话首条空流（仅 done） | ✅ | chat 1；界面「供应商没有返回任何内容（可能不兼容流式接口…）」；无「中途断开」字样 |
| D 401 无前缀 | ✅ | chat 1；界面「API Key 无效或没有权限（HTTP 401）：Authentication failed」；**无「更换 API Key」按钮、无 platform.deepseek.com 链接** |
| D2 402 无前缀 | ✅ | chat 1；界面「账户余额或额度不足（HTTP 402）：Insufficient balance」；**无「充值」链接** |
| E 500 无前缀 | ✅ | chat **2**（间隔 1282ms）；最终「服务端重试成功」 |
| R2 500+HTML | ✅ | chat **2**（间隔 1282ms）；最终「HTML五百重试成功」；**未出现「网页错误页」**（HTML 不再吞状态码） |
| F 参数被拒 | ✅ | chat 2；第 1 次 body 带 `"enable_thinking":true`，第 2 次 body **无** `enable_thinking`/`thinking`；界面「参数重试成功」 |
| G 不支持图片去图 | ✅ | chat 2；第 1 次 body 含 `image_url`，第 2 次 **无** `image_url` 且 content=`[已忽略 1 张图片：当前模型不支持图片]`；界面「去图后回答成功」 |
| G2 `unknown variant image_url, expected text` | ✅ | chat 2；第 1 次 body 含 `image_url`，第 2 次 **无** `image_url`（含「已忽略」占位）；界面「DeepSeek 文案去图成功」 |
| J `The image is too large to process` | ✅ | chat **1**（未触发去图重试）；第 1 次 body 含 `image_url`；界面原始文案「The image is too large to process」 |
| H1 429 重试 | ✅ | chat **2**（间隔 1262ms）；界面「429 重试成功」 |
| H2 无状态 HTML 错误页 | ✅ | chat **1**；界面「供应商返回了网页错误页，通常是网关/防火墙拦截或地址填错：<html>…502 Bad Gateway…」 |
| H3 已有标题会话空流 | ✅ | chat **1**（预热另计）；界面「供应商没有返回任何内容（…）」；非空白 |
| R3（补充）413+HTML | ✅ | chat 1；界面「请求体太大（HTTP 413）：<html>…」。**未按网页错误页处理**，说明有 status 时状态码优先 |

所有用例的 `noticeControls` 均为空数组、页面 `officialDeepSeekLinks` 均为 0。

## 其它观察 / 未动态验证

1. **401/402 不再出现 DeepSeek 官方入口**：符合本轮改动目的。401/402 的界面文案来自 `friendlyError`（含 HTTP 状态码），不是旧的官方模板；未发现「更换 API Key」按钮或 `platform.deepseek.com` 充值链接。
2. **J 的文案**：`The image is too large to process` 原样显示英文（没进任何中文关键词分支），本轮要求只验证「不去图重试」，该点通过；文案是否要中文化不在本轮验收范围。
3. **原生改动未动态验证**（假桥无法执行原生 HTTP）：`[DONE]` 立即收尾、text/plain 分支补发 `done` 属静态改动；仅确认安装包 DEX 内含 `handleStreamLine` / `emitStreamLines` 等代码，且源码逻辑已核对。
4. **bridge 5 分钟兜底定时器**：无法等满 5 分钟；本轮所有用例均在数秒内正常结束，未出现「请求超时」误触发，说明没有立即误触发。
5. 本次首个完整跑批曾因我 PowerShell 输出管道截断被中止（非 App 问题），其后已重跑完整批次，最终结果取自完整批次；中止批次留下的 provider=custom 与测试会话已一并恢复/清理。

## 现场恢复

| 项目 | 测试前 | 测试后 |
|---|---|---|
| provider（native / chatDisplayPrefs / localStorage） | `deepseek` | 已恢复 `deepseek`（三处确认） |
| thinking（`localStorage['chat-demo:thinking']`） | `false` | 已恢复 `false` |
| 原生自定义配置（`CustomAndroid.getConfig()`） | `{}` | 仍为 `{}`（只用页面 JS 假桥，未调用原生 save/clear） |
| 会话 | 743 条 | 本轮/中止批次共 31 条测试会话已按 IndexedDB 精确删除，回到 **743 条**，`VR-` 残留 0 |
| 页面 | 首页 | 已 reload 回正常首页；截图 `screenshots/final-home-4512.png` |

约束遵守：未修改仓库业务代码、未执行 git/build/安装 APK；只在 `tools/dev/verify-runtime/` 新增验证脚本；未发真实外网请求。设备当前仍为 4.5.12 / 267。

## 证据文件

- `vr-run-4512.mjs`：本轮 15 个必测 + 1 个补充用例自动化（`node vr-run-4512.mjs`）
- `vr-run-4512.log`：完整运行输出与结果 JSON
- `vr-restore.mjs`：provider/thinking 恢复脚本
- `vr-cleanup.mjs`：测试会话清理（按 `VR-` 正文或 `vr-pixel.png` 附件精确匹配）
- `screenshots/final-home-4512.png`：恢复后的设备截图
- 前两轮材料：`vr-report.md`、`vr-report-4510.md`、对应 `vr-run*.mjs` / `*.log`
