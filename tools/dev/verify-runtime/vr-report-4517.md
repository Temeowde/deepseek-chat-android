# 终验报告：4.5.17 / versionCode 272 真实端到端原生验证

本次继续使用上一轮的方案：PC 上 Node 内置 `http` mock（127.0.0.1:11434）+ `adb reverse tcp:11434 tcp:11434`，用**真实原生桥** `saveConfig` 配置 `http://127.0.0.1:11434/cN`、provider=custom，正常走 UI 发消息，真实执行原生 HttpURLConnection / SSE 解析，再从 CDP 读界面文字、从 mock 读请求记录。**无假桥、无真实外网请求。**

## 环境与版本一致性

- 设备 `WWI7YPJBFQEE7DHY`，`dumpsys package` 确认 **4.5.17 / versionCode 272**；页面 `static/js/main.f856a92e.js`。
- 设备 base.apk SHA256 = `FB7EC2E431FEAAEBBA5DA150D6D385846BCBDFE858877F067F66215B57AF1046` = 仓库 `DeepSeek-Chat-4.5.17.apk`。
- APK 内 bundle `main.f856a92e.js` SHA256 = `4161F0E252565A7FC41C97FBC181CF4DBB13EDC098F45B93327B1820FC9FEDD4` = 仓库 `web/dist` 同名文件。
- 仓库 Manifest 含 `android:usesCleartextTraffic="true"`；mock 实际收到全部明文 http 请求，无「Cleartext not permitted」。

## 结果表（8/8 通过）

| 用例 | 通过 | 证据（mock 请求数 / 界面文字 / 继续生成 / 错误气泡） |
|---|---|---|
| 1 标准 OpenAI SSE（每帧 `finish_reason:null`，末帧 `"stop"`，+[DONE]） | ✅ | 1 次 `/c1/chat/completions`；正文「标准一，标准二，标准三」；**无**「继续生成」、无错误 |
| 2 帧全 `finish_reason:null`、无末帧 finish、无 [DONE] 直接断开（P1 回归） | ✅ | 1 次 `/c2/chat/completions`；正文「中断前第一段，第二段仍然保留」；**出现「继续生成」**；无错误 |
| 3 `data:\t[DONE]`（tab 空白变体） | ✅ | 1 次 `/c3/chat/completions`；正文「tab DONE 正常」；**无**「继续生成」、无错误；assistant 正文中无「[DONE]」脏内容 |
| 4 `Content-Type: text/html` + UTF-8 BOM 的 WAF 页 | ✅ | 1 次 `/c4/chat/completions`；错误气泡「供应商返回的是网页而不是接口数据（可能是网关/防火墙/WAF 拦截或 Base URL 填成了官网）： WAF blocked」；**没有**变成「无法识别的内容」 |
| 5 原生 saveConfig 校验（前导零 / 尾点 / 正常私有 IP） | ✅ | `http://010.0.0.1:11434/v1` → **`{"ok":false}`**；`http://172.16.0.1.:11434/v1` → **`{"ok":false}`**；`http://172.16.0.5:11434/v1` → **`{"ok":true}`**；之后 `getConfig()` = `{... "local":true,"hasKey":false,"keyLength":0}` |
| 6 本地配置重开设置页显示 | ✅ | 真实原生保存 `http://127.0.0.1:11434/v1`（空 Key）→ 设置→数据管理→自定义 API：显示 **「本地/局域网服务一般不需要 API Key，可直接保存使用」**；`hasKeyMissingError=false`；Key 区域**没有**空输入框（只有 Base URL / 模型两个输入框）；「供应商设置」区块正常显示 |
| 7a 回归：标准 SSE | ✅ | 1 次 `/c5/chat/completions`；正文「回归标准」；无「继续生成」、无错误 |
| 7b 回归：无空行 SSE（三行 data） | ✅ | 1 次 `/c6/chat/completions`；正文「回归无空行ABC」完整显示；无「继续生成」、无错误 |

## 关键结论

- **`finish_reason:null` 判定 bug 已修复**：用例 1 证明 null 帧不再被误判为「已收到 finish」，用例 2 证明「无 finish_reason、无 [DONE]」时 `complete=false` 会让前端标 `max_tokens` 并出现「继续生成」；4.5.16 上用例 2 不会出现按钮。
- **[DONE] 空白变体**：`data:\t[DONE]` 被正确识别为结束，不产生脏内容。
- **BOM WAF 页**：带 UTF-8 BOM 的 HTML 仍走「网页而不是接口数据」提示。
- **私有 IP 校验**：前导零、尾点写法均被拒绝；正常私有段（172.16.0.5）允许 http + 空 Key 保存。
- **设置页显示**：本地/局域网配置重开设置页时显示免 Key 提示，不再显示空 Key 输入框或「保存后没有读到 API Key」。
- 说明：首次跑批 c3 的「失败」是我判定脚本把 `bodyTail`（含用户消息，而本次用户消息文本里故意写了 `[DONE]`）也算进去造成的误报；只看 assistant 正文后修正判定并整批重跑，最终 8/8 通过。

## 现场恢复（全部确认）

| 项目 | 结果 |
|---|---|
| provider | `deepseek`（native / `chatDisplayPrefs` / localStorage 三处确认） |
| 原生自定义配置 | 已 `CustomAndroid.clear()`，`getConfig()` = `{}` |
| thinking | `false` |
| 测试会话 | 两轮跑批 + 调试共 13 条 `VR-` 会话已按 IndexedDB 精确删除，回到 **743 条基线**，`VR-` 残留 0 |
| adb reverse | 已 `adb reverse --remove-all`，`reverse --list` 为空 |
| mock 服务 | 已停止（端口 11434 关闭，后台任务结束） |
| 页面 | 回正常首页，截图 `screenshots/final-home-4517.png`；设备仍为 4.5.17 / 272 |

约束遵守：未 build、未装包、未改仓库业务代码；mock 仅用 Node 内置 `http`；无真实外网请求。

## 证据文件

- `mock-4517.mjs`：本地 mock（6 种响应形态 + `_stats` 请求记录）
- `vr-e2e-4517.mjs`：真实原生端到端自动化（8 个检查项）
- `vr-e2e-4517b.log`：最终完整运行输出与结果 JSON（`vr-e2e-4517.log` 为含 c3 误判的首次跑批）
- `vr-debug-c3.mjs`：c3 调试脚本（证明 assistant 正文无 [DONE]）
- `vr-restore2.mjs` / `vr-cleanup.mjs`：现场恢复与会话清理
- `screenshots/final-home-4517.png`：恢复后的设备截图
