# 最后一轮冒烟验证报告（目标版本：4.5.14 / versionCode 269）

## 环境与版本一致性（只读核验）

- 设备 `WWI7YPJBFQEE7DHY`；`dumpsys package` 确认 **4.5.14 / versionCode 269**；页面 `file:///android_asset/chat/index.html`，加载 `static/js/main.fdb02323.js`。
- 设备 base.apk SHA256 = `270BE0CBB2C36B32817F687D8364391DE05CFBCFEFBFFBD17A0E7C6A1F1349A4`，与仓库 `DeepSeek-Chat-4.5.14.apk` 完全相同。
- APK 内 bundle `main.fdb02323.js` SHA256 = `5B4412101C81852F13E7189AE9D3BF24E29B71506CC04E231DA9C7DCFB88FE83`，与仓库 `web/dist/static/js/main.fdb02323.js` 哈希一致。
- 安装包 bundle 已**不含**「模型只返回了思考过程」错误文案，仍含「供应商没有返回任何内容」与「继续生成」，与本轮改动一致。
- 方法同前几轮：页面内 JS 假桥覆盖 `window.CustomAndroid`，事件经真实 `__customBridgeDeliver` 回灌，由真实前端消费；**不发任何真实网络请求**；每用例前 reload；B2/B3 用 `localStorage['chat-demo:thinking']='true'` + reload 开启思考；测后恢复。

## 结果表（6/6 通过）

| 用例 | 通过 | 关键证据（界面文字 / chat 次数） |
|---|---|---|
| A 正常流式（chunk 带 finish_reason） | ✅ | chat 1；界面「你好，世界」；无错误气泡 |
| B2 只有 thinking chunk + done | ✅ | chat 1；思考内容「让我先仔细想一想这个问题…」正常显示；**无错误气泡**（`noticeText=null`），不再出现「模型只返回了思考过程」；思考块标题为「已停止」（`messageThinkStopped`，思考结束标记，非错误） |
| B3 只有 thinking chunk + finish_reason=length + done | ✅ | chat 1；思考内容正常显示；无错误气泡；出现 **「继续生成」** 按钮（说明按 `status=done` + `stopReason=max_tokens` 正常收尾、上下文保留） |
| C 只有 done（无任何 chunk） | ✅ | chat 1；界面「供应商没有返回任何内容（可能不兼容流式接口，或模型被限流），请换一个模型或稍后重试」 |
| D 401 无前缀 body | ✅ | chat 1；界面「API Key 无效或没有权限（HTTP 401）：Authentication failed」；`noticeControls=[]`、页面无 `platform.deepseek.com` 链接 |
| E 500 无前缀 body | ✅ | chat **2**、间隔 1284ms；最终界面「服务端重试成功」 |

所有用例均无 DeepSeek 官方入口/链接。

## 失败 / 无法验证

- 无未通过用例。
- 本轮改动纯前端（思考-only 收尾），无原生改动需要假桥之外的手段；没有「无法验证」项。

## 现场恢复

| 项目 | 测试前 | 测试后 |
|---|---|---|
| provider（native / chatDisplayPrefs / localStorage） | `deepseek` | 已恢复 `deepseek`（三处确认） |
| thinking（`localStorage['chat-demo:thinking']`） | `false` | 已恢复 `false` |
| 原生自定义配置（`CustomAndroid.getConfig()`） | `{}` | 仍为 `{}`（只用页面 JS 假桥，未调用原生 save/clear） |
| 会话 | 743 条 | 本轮 6 条测试会话已按 IndexedDB 精确删除，回到 **743 条**，`VR-` 残留 0 |
| 页面 | 首页 | 已 reload 回正常首页；截图 `screenshots/final-home-4514.png` |

约束遵守：未修改仓库业务代码、未执行 git/build/安装 APK；只在 `tools/dev/verify-runtime/` 新增验证脚本；未发真实外网请求。设备当前仍为 4.5.14 / 269。

## 证据文件

- `vr-smoke-4514.mjs`：本轮 6 个用例自动化（`node vr-smoke-4514.mjs`）
- `vr-smoke-4514.log`：完整运行输出与结果 JSON
- `vr-cleanup.mjs`：测试会话清理
- `screenshots/final-home-4514.png`：恢复后的设备截图
- 前三轮材料：`vr-report.md`、`vr-report-4510.md`、`vr-report-4512.md` 及对应脚本/日志
