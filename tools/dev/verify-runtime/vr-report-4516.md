# 真实端到端原生验证报告（4.5.16 / versionCode 271）

本次**不使用假桥**：PC 上起 Node 内置 `http` mock 服务（127.0.0.1:11434），`adb reverse tcp:11434 tcp:11434` 让手机访问；用**真实原生桥** `saveConfig` 配置 `http://127.0.0.1:11434/cN`、provider 切 custom，正常走 UI 发消息，真实执行原生 `HttpURLConnection` + SSE 解析，再从 CDP 读界面文字、从 mock 服务读收到的请求。

## 环境与版本一致性

- 设备 `WWI7YPJBFQEE7DHY`，`dumpsys package` 确认 **4.5.16 / versionCode 271**；页面 `static/js/main.44783309.js`。
- 设备 base.apk SHA256 = `6082E2255A1E453D9148BFFB4B09F63E1F28EBFA436A657693A720B577D10998` = 仓库 `DeepSeek-Chat-4.5.16.apk`；APK 内 bundle `main.44783309.js` SHA256 = `EE83D25170203671E08BDA32D33C4156DD10C1095B14E5AE895949D6EBD97FE7` = 仓库 `web/dist` 同名文件。
- 仓库 `dec2/AndroidManifest.xml`（14:15:35 更新）含 `android:usesCleartextTraffic="true"`，与动态结果一致。

## 结果表（9/9 通过）

| 用例 | 通过 | 证据（mock 请求数 / 路径 / 界面文字） |
|---|---|---|
| 1 标准 SSE（两帧 + [DONE]） | ✅ | 1 次 `/c1/chat/completions`；界面「标准SSE 正常」；无错误、无「继续生成」 |
| 2 无空行 SSE（三行 data + [DONE]） | ✅ | 1 次 `/c2/chat/completions`；界面「无空行第一段第二段」全部显示；无错误（4.5.15 的同场景病态已消除） |
| 3 非流式 JSON + text/plain | ✅ | 1 次 `/c3/chat/completions`（响应为 `text/plain` 整段 JSON）；界面「一次性回答」；无错误、无「继续生成」 |
| 4 200 + text/html 网页 | ✅ | 1 次 `/c4/chat/completions`；错误气泡「供应商返回的是网页而不是接口数据（可能是网关/防火墙/WAF 拦截或 Base URL 填成了官网）： WAF blocked」 |
| 5 finish_reason 结束、无 [DONE] | ✅ | 1 次 `/c5/chat/completions`；界面「finish_reason 正常结束」；**无**「继续生成」、无错误 |
| 6 无 finish_reason、无 [DONE] 直接断开 | ✅ | 1 次 `/c6/chat/completions`；正文「中断前第一段，第二段仍然保留」保留；**出现「继续生成」按钮**；无错误气泡 |
| 7 空流（只有 [DONE]） | ✅ | 1 次 `/c7/chat/completions`；错误气泡「供应商没有返回任何内容（可能不兼容流式接口，或模型被限流）…」 |
| 8 多行 data 拼成合法 JSON | ✅ | 1 次 `/c8/chat/completions`；界面「多行累积成功」；无错误 |
| 9 HTTP 500 JSON 错误 → 重试 | ✅ | **2 次** `/c9/chat/completions`（第一次 500 `{"error":{"message":"upstream failed"}}`，第二次 SSE 成功）；界面最终「第二次请求成功」；无错误气泡 |

## 明文 HTTP / 关键结论

- **明文 http 确实发出去了**：9 个用例共 10 次请求全部到达 PC 上的 mock（`/c1…/c9/chat/completions`），没有任何「Cleartext not permitted」错误气泡/失败；与 manifest `usesCleartextTraffic=true` 一致。
- mock 记录的请求头：`User-Agent: DeepSeekChat/3.3.0`，**无 Authorization**（空 API Key 未发头），Content-Type `application/json`、path/model 均正确。
- 说明：第一次跑 c8 失败是**我 mock 的拆分写错**（第二行少了外层 `}`，拼出的 JSON 不合法），不是 App 问题；修正 mock 后整批重跑，最终结果 9/9 通过。

## 现场恢复

| 项目 | 结果 |
|---|---|
| provider | 已恢复 `deepseek`（native / `chatDisplayPrefs` / localStorage 三处确认） |
| 原生自定义配置 | 已 `CustomAndroid.clear()`，`getConfig()` = `{}` |
| thinking | 已恢复 `false` |
| 测试会话 | 两轮跑批 + 调试共 19 条 `VR-` 会话已按 IndexedDB 精确删除，**762 → 743 条基线**，`VR-` 残留 0 |
| adb reverse | 已 `adb reverse --remove-all`，`reverse --list` 为空 |
| mock 服务 | 已停止（`/_shutdown` + 进程确认，端口 11434 已关闭） |
| 页面 | 回正常首页，截图 `screenshots/final-home-4516.png`；设备仍为 4.5.16 / 271 |

约束遵守：未 build、未装包、未改仓库业务代码；mock 只用 Node 内置 `http`（无第三方依赖）；所有测试均在本机 mock 上，无真实外网请求。

## 证据文件

- `mock-4516.mjs`：本地 mock 服务（9 种响应形态 + `_stats` 请求记录）
- `vr-e2e-4516.mjs`：真实原生端到端自动化（9 用例）
- `vr-e2e-4516b.log`：最终完整运行输出与结果 JSON（`vr-e2e-4516.log` 为含 mock bug 的首次跑批）
- `vr-debug-c8.mjs`：c8 原生桥事件调试脚本（工程记录）
- `vr-cleanup.mjs` / `vr-restore.mjs`：会话清理与现场恢复
- `screenshots/final-home-4516.png`：恢复后的设备截图
