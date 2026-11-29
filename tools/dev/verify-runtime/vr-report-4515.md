# 第五轮运行时验证报告（目标版本：4.5.15 / versionCode 270）

## 环境与版本一致性（只读核验）

- 设备 `WWI7YPJBFQEE7DHY`；`dumpsys package` 确认 **4.5.15 / versionCode 270**；页面 `file:///android_asset/chat/index.html`，加载 `static/js/main.48e0bbaf.js`。
- 设备 base.apk SHA256 = `FC5CDB81E39DB07B828DBEE19BFC1D0FE4D3D1406E44CD62ECFB62B800336FE1`，与仓库 `DeepSeek-Chat-4.5.15.apk` 完全相同。
- APK 内 bundle `main.48e0bbaf.js` SHA256 = `DA61A3A0B648B28B8A42698DFC6C590B6CBDE00128571B9386130C7484B39A3E`，与仓库 `web/dist/static/js/main.48e0bbaf.js` 一致；bundle 含两条新 toast 文案。
- 安装包 DEX 含本轮原生新代码字符串：`供应商返回的是网页而不是接口数据`、`handleStreamLine`、`emitStreamLines`、`complete`、`isPrivateHost`。
- 方法：A/B/C/S/T/U 使用 JS 假桥（覆盖 `window.CustomAndroid`，事件经真实 `__customBridgeDeliver` 回灌，**不发真实网络请求**）；toast 用页面内轮询 `[class*="toast"]/[role="status"]` 记录。H 使用**真实原生桥**，只调用 `saveConfig/getConfig/clear`，**未发任何 chat 请求**。

## 结果表（7/7 通过）

| 用例 | 通过 | 关键证据 |
|---|---|---|
| A 正常流式（chunk 带 finish_reason + done 无 complete） | ✅ | chat 1；界面「你好，世界」；无错误 |
| B 出正文后 done 带 `complete:false` | ✅ | chat 1；界面「已生成一部分」+ **「继续生成」按钮**（可见）；无错误气泡 |
| C 只有 done（无 chunk） | ✅ | chat 1；界面「供应商没有返回任何内容（可能不兼容流式接口，或模型被限流），请换一个模型或稍后重试」 |
| S HTML 清洗（status=500 + HTML body） | ✅ | chat **2**；界面「供应商服务端出错（HTTP 500），稍后重试：**502 Bad Gateway nginx**」；`containsHtmlTags=false`（无 `<html>/<body>` 等标签） |
| T 去图重试 toast | ✅ | chat 2；第 1 次 body 含 `image_url`，第 2 次不含且占位「已忽略」；toast = **「当前模型不支持图片，已自动跳过历史/本轮图片」**；界面「去图后回答成功」 |
| U 参数被拒 toast | ✅ | chat 2；第 1 次 body 含 `"enable_thinking"`，第 2 次不含；toast = **「这个模型不接受思考开关参数，已按普通模式回答」**；界面「参数降级后回答成功」 |
| H 本地 http 原生接受路径 | ✅ | 真实原生桥：`saveConfig` 返回 **`{"ok":true}`**；`getConfig()` = `{"name":"t","baseUrl":"http://127.0.0.1:11434/v1","model":"llama3","hasKey":false,"keyLength":0}`；`clear()` 后 `getConfig()` 回到 `{}`；全程无 chat 调用 |

所有用例无 DeepSeek 官方链接。

## 未动态验证 / 说明

1. **原生侧改动只做了静态核对**（假桥不执行原生 HTTP）：SSE 多行 `data:` 累积、`done.complete` 计算（无 `[DONE]`/无 finish_reason → false）、`text/html` 明确报「供应商返回的是网页而不是接口数据」、火山方舟 `thinking.type`。证据：安装包 DEX 含对应新字符串/方法（见上），APK 与仓库构建产物哈希一致。
2. H 的配置写入只验证「保存/读取/清空」路径，按任务要求没有触发真实 chat；`127.0.0.1:11434` 无服务也不影响该用例。
3. 首次跑批中 A 用例因为我脚本切换 provider 后没有 reload（页面 settings store 仍是 deepseek，被「先填 API Key」拦截），非 App 问题；已修正脚本并完整重跑，最终结果取自完整批次。

## 现场恢复

| 项目 | 测试前 | 测试后 |
|---|---|---|
| provider（native / chatDisplayPrefs / localStorage） | `deepseek` | 已恢复 `deepseek`（三处确认） |
| thinking（`localStorage['chat-demo:thinking']`） | `false` | 已恢复 `false` |
| 原生自定义配置 | `{}` | 已 `clear()` 回到 `{}`（H 用例；恢复后确认） |
| 会话 | 743 条 | 本轮 12 条测试会话已按 IndexedDB 精确删除，回到 **743 条**，`VR-` 残留 0 |
| 页面 | 首页 | 已 reload 回正常首页；截图 `screenshots/final-home-4515.png` |

约束遵守：未修改仓库业务代码、未执行 git/build/安装 APK；只在 `tools/dev/verify-runtime/` 新增验证脚本；未发真实外网请求。设备当前仍为 4.5.15 / 270。

## 证据文件

- `vr-run-4515.mjs`：本轮 7 个用例自动化（`node vr-run-4515.mjs`）
- `vr-run-4515.log`：完整运行输出与结果 JSON
- `vr-cleanup.mjs`：测试会话清理
- `screenshots/final-home-4515.png`：恢复后的设备截图
- 前四轮材料：`vr-report.md`、`vr-report-4510.md`、`vr-report-4512.md`、`vr-report-4514.md` 及对应脚本/日志
