<h1 align="center">DeepSeek Chat</h1>

<p align="center">把 DeepSeek 的官方对话同步到手机，用自己选的模型接着聊。</p>

<p align="center">
  <a href="https://github.com/Temeowde/deepseek-chat-android/releases">所有版本</a> ·
  <a href="CHANGELOG.md">更新记录</a> ·
  <a href="https://github.com/Temeowde/deepseek-chat-android/issues">问题反馈</a>
</p>

**DS Chat 5.0 是一款纯原生的非官方 Android 客户端。** 这个版本用 Kotlin 重写了 4.x 的 WebView 客户端，从聊天界面、消息排版到本地存储都采用原生实现。日常启动和聊天不再创建 WebView，只有首次迁移旧数据和登录 DeepSeek 官方网页时会用到它。

在含 10.7 万条消息的本地库中，切换到一段两万条消息的长对话，实测耗时 **23–27 ms**。新版 Release 安装包约 **9.9 MB**。

## 下载

| 版本 | 适合谁 | 安装包 |
| --- | --- | --- |
| **v5.0.0-beta.2.1** · 最新公测版 | 想试用原生界面、分支树和聊天记录找回 | **[国内高速直链](https://cnb.cool/temeowde/deepseek-chat-android/-/releases/download/v5.0.0-beta.2.1/DeepSeek-Chat-5.0.0-beta.2.1.apk)** · [GitHub 下载](https://github.com/Temeowde/deepseek-chat-android/releases/download/v5.0.0-beta.2.1/DeepSeek-Chat-5.0.0-beta.2.1.apk) |
| **v4.7.2** · 旧版稳定版 | 仍需导出 CSV、纯文本分享等旧版功能 | [下载 4.7.2 APK](https://github.com/Temeowde/deepseek-chat-android/releases/download/v4.7.2/DeepSeek-Chat-4.7.2.apk) |

两个版本均支持 Android 8.0 及以上。5.0 公测版支持 `arm64-v8a` 和 `armeabi-v7a`。

<details>
<summary>校验 5.0.0-beta.2.1 安装包 · SHA-256</summary>

```text
e8aaacd76916339b367fcb4d2e0683e7be9988ba80d82c6066c28fad50f823d4
```

</details>

**为什么先公测？** 这次重写改动了消息存储、分支和同步逻辑。等日常对话以及备份、导入、导出、找回、同步都验证稳定后，再发布 `v5.0.0` 正式版。公测用户届时可在应用内一键升级。

## 快速上手

1. **安装 APK。** 从 3.x 或 4.x 升级，请先备份重要对话，再直接覆盖安装。首次迁移期间请保持应用在前台。详见[升级须知](#升级须知)。
2. **选择聊天服务。** 打开「设置 → 数据管理 → 自定义 API」，任选一种。
   - **DeepSeek** · 填入在 [DeepSeek 开放平台](https://platform.deepseek.com/api_keys) 创建的 API Key。
   - **WorkBuddy** · 登录并选择模型。可以固定使用一个账号，也可以把多个账号加入额度池。
   - **自定义 API** · 从 27 家第三方服务商预设中选择，或填写自己的接口地址，按需配置密钥和模型。
3. **同步官方历史（可选）。** 在「设置 → 账号管理」登录 DeepSeek 官方账号，点「手动同步官方对话」并确认。仅当本机没有任何对话时，首次登录会自动同步一次。

> **登录 DeepSeek 官方账号只用于同步历史。** 消息由你选择的聊天服务处理，额度和计费也由该服务商决定。

## 5.0 的日常使用

### 在长对话里找到上次聊到的地方

- **切换会话**时先显示末尾 40 条消息，再从后台补齐历史。流式回复只重绘变化的部分。草稿和待发附件按会话保存，平板和折叠屏在窗口足够宽时自动切换为双栏。
- **点标题打开分支树**，默认只看主线，单轮重试和改写按需展开。可按时间或消息数排序、搜索分支，或从某条消息只看它的后续分叉。
- **手动切换或恢复分支后，5 秒内可撤回。** 如果编辑提问或重新生成回答隐藏了至少 20 条后续消息，也能一键返回。错过提示后，「最近切换」仍可查到这段对话最近 20 次分支切换。
- **侧栏搜索**可同时查标题和正文，点中结果先只读预览，再决定切回去继续聊，或另存为新对话。

### 读公式、查资料、分享一段回答

- **Markdown 与 LaTeX** 原生排版，支持代码高亮、表格、行内公式和可横滑的宽公式。`\fcolorbox`、`\colorbox` 可绘制彩色卡片，深色模式下自动调整文字对比度。
- **文档在手机上离线解析**，支持 PDF、DOCX、PPTX、XLSX、TXT 和代码，单次最多 50 个附件，单文件上限 64 MB。发送时，相关内容会交给所选模型服务处理。
- **智能搜索**支持 DeepSeek、OpenAI 兼容接口、Anthropic、Gemini、OpenRouter 和 WorkBuddy，可使用服务商的搜索能力或配置 DeepSeek 辅助密钥。粘贴链接可直接读取最多 4 篇公开 HTTPS 网页，点引用角标查看来源。
- **按住说话**时显示 46 段实时声纹，上滑取消。回复可自动朗读，DeepSeek 提供贝壳、白浪、海星、暗潮四种音色。
- **从相册多选照片**，旋转、裁剪后直接提问。分享时可逐条勾选问答，流式生成 PNG 长图，也可跨段选字，把几句话单独做成选段长图。

### 误删、换机和两边同时续聊

在 **「设置 → 数据管理 → 聊天记录找回（测试）」** 中，可以找回误删的消息、检查分支异常，也能查看同步或修复前的记录。删除类和修改类快照各保留最近 5 批。恢复时会新建一份「找回 · 原标题」，保留当前对话。

- **本机备份**开启后每 2 分钟检查一次变化，完整备份和增量备份保存在 `/sdcard/DS-Chat`。消息总数骤降超过 20% 时会额外保留此前的备份。自动清理只处理本次安装创建且内容未变的文件。
- **换机或合并记录**时，可按需勾选会话导出，导入本机备份或官方导出的 ZIP，也能直接粘贴官方下载链接。导出后会回读校验，区分附件缺失与文件损坏。
- **官方同步只合并新增内容**，不会删除或覆盖本地对话。若同一段对话在手机和官方端都聊出了新内容，官方端的后续会单独列为「续聊」，两边都能继续。

### 管理额度与更新

**WorkBuddy 多账号额度池**可优先使用临期积分，也可手动指定顺序和保底额度。支持批量查余额、签到和查看换号记录。发送前遇到限流、额度不足等情况可自动换号。请求一旦发出，就不会换号重发。

**用量面板**按轮次和整段会话统计 Token 数与估算费用，还可查看缓存命中率和上下文占用。

应用启动时会静默检查一次更新，也可打开「设置 → 检查更新」。下载后会校验 SHA-256、包名和版本，另有 GitHub 备用下载入口。

## 升级须知

**从 3.x / 4.x 升级时，请勿先卸载。** 覆盖安装后，首次启动会离线迁移旧版 IndexedDB 中的会话、分支、附件和偏好设置。缺少附件时，应用会尝试从旧备份补回原件。

迁移过程不会修改或删除旧版 `app_webview` 目录，**升级前的旧数据 100% 保留**，供回滚到 4.x 时使用。5.0 新增的对话不会写回旧库，回退前请另行导出。不要通过卸载或清除应用数据来回退。

从 **4.7.2** 升级，有四处变化值得留意。

| 项目 | 5.0.0-beta.1 的行为 |
| --- | --- |
| 官方同步 | 已有本地对话时，启动、切回应用和侧栏下拉均不会自动同步。请在「账号管理」中手动确认。 |
| 手动导出 | 默认打开系统文件保存器，自选目录。没有保存器时可保存至「下载/DS-Chat」或使用系统分享。单包上限 512 MiB，超出可分批导出。 |
| 朗读 | 切换音色不再自动试听。优先使用 DeepSeek 开放平台，未配置密钥或请求失败时回退到 Android 系统 TTS。 |
| 暂缺功能 | 表格全屏展开与 CSV 导出、分享页纯文本模式、手动「压缩上下文并继续」按钮暂未提供。长上下文会自动节选，超限时重试。普通手机目前锁定竖屏。 |

## 测试与反馈

以下为 `v5.0.0-beta.1` 在 **120 Hz 真机**上的实测结果。本地数据库 118 MB，共 10.7 万条消息。

| 场景 | 结果 |
| --- | --- |
| 切入含 20,358 条消息的会话，当前路径 8,840 条 | 23–27 ms，命中缓存时 5–14 ms |
| 通过侧栏连续切换 7 次会话 | `Missed Vsync = 0`，`p95 = 14 ms` |

JVM 单元测试 **111/111 通过**。另有 **92 项 Android 仪器化测试**，覆盖历史记录完整性、WorkBuddy 账号池和历史样本。

公测期间尤其欢迎反馈日常对话和数据管理问题。提交 [Issue](https://github.com/Temeowde/deepseek-chat-android/issues) 时，请附上复现步骤和「设置 → 帮助与反馈」中复制的版本与设备信息。遇到分支或记录异常，可在找回中心导出不含聊天正文、附件和用户设置的 `DS-structure.zip`，请勿公开上传聊天备份或密钥。

## 源码与构建

当前 `master` 分支保留的是 **v4.7.x 的 WebView 工程**。5.0 原生工程包含 125 个源码文件、约 4.3 万行代码，计划在正式版发布时合入主分支。

<details>
<summary>构建 v4.7.x · 环境、命令与目录结构</summary>

需要 JDK 17、Node.js 22 及以上、Android SDK（Build Tools 35、Platform 35）。构建所需的 smali 工具及其依赖已随仓库提供。

**Windows**

```powershell
# 默认读取 ANDROID_HOME / ANDROID_SDK_ROOT，也可显式指定 SDK 路径
$env:ANDROID_SDK = 'D:\AndroidToolchain\sdk'

# 默认使用 ~/.android/debug.keystore（androiddebugkey / android）
# 如需使用自己的签名，设置以下环境变量
# $env:KEYSTORE='path/to/release.keystore'
# $env:KS_ALIAS='release'
# $env:KS_PASS='密码'

powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

**Linux / macOS** 可运行 `./assemble.sh`，需要 Python 3。

产物为 `DeepSeek-Chat-<版本号>.apk`，版本号取自 `web/package.json`。以 v4.7.2 为例，安装命令如下。

```bash
adb install -r DeepSeek-Chat-4.7.2.apk
```

**目录结构**

```text
src/smali/            smali 汇编代码
src/smali_classes2/   第二组 smali 汇编代码
src/java/             Android 附件、显示偏好、官方账号、本地备份、分享和来源阅读页
dec2/                 资源与 AndroidManifest
web/src/              React / TypeScript 聊天前端
web/mobile/           手机交互、样式和图标
wicon/                矢量图标
tools/                smali.jar 及构建依赖
tools/dev/            开发期真机调试脚本，不参与构建
build.ps1             Windows 构建脚本
assemble.sh           Linux / macOS 构建脚本
tests/                离线回归和仅供调试的真机测试音源
```

**单独构建前端**

```bash
npm --prefix web ci --ignore-scripts
npm --prefix web run build
```

带内容哈希的资源和入口文件会输出到 `web/dist/`，随后打进 APK。WebView 从 `file:///android_asset/chat/index.html` 加载页面。详见[技术说明](TECHNICAL.md)。

</details>

## 许可

见 [LICENSE](LICENSE)。DeepSeek Chat（DS Chat）是独立开发的非官方 Android 客户端，与 DeepSeek 官方无隶属关系。
