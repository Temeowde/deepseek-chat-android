# DeepSeek Chat

DeepSeek Chat（DS Chat）是一款非官方 DeepSeek Android 客户端。从 **5.0** 开始彻底告别 WebView，全面改用纯原生 Android（Kotlin）重写；支持登录官方账号手动同步会话、自备 API Key 或多账号池续聊，聊天记录保存在本机 SQLite，并提供完善的备份恢复、分支树管理与应用内更新。

## 下载

**[下载 v5.0.0-beta.1 APK（全原生公测版）](https://github.com/Temeowde/deepseek-chat-android/releases/download/v5.0.0-beta.1/DeepSeek-Chat-5.0.0-beta.1.apk)** · [v4.7.2（旧版 WebView 稳定版）](https://github.com/Temeowde/deepseek-chat-android/releases/download/v4.7.2/DeepSeek-Chat-4.7.2.apk) · [所有版本](https://github.com/Temeowde/deepseek-chat-android/releases) · [更新记录](CHANGELOG.md)

支持 Android 8.0 及以上（`arm64-v8a` / `armeabi-v7a`），可直接覆盖旧版 4.x 并无损自动迁移本地数据。建议升级公测版前先在「设置 → 数据管理」导出或备份一次重要对话。

> 登录官方账号只用于同步官方会话历史。发送消息走 DeepSeek 开放平台或自备服务商，需要在「设置 → 数据管理 → 自定义 API」配置对应凭据。

## 主要功能

- **纯原生架构与高刷性能**。5.0 彻底移除 WebView 聊天界面，全原生 Kotlin 实现消息流、Markdown、代码高亮与公式渲染；通过会话尾窗缓存、SQLite 覆盖索引与视图复用，数万条消息的超长对话也可毫秒级顺滑切换，120Hz 推拉侧边栏零掉帧。
- **原生 LaTeX 公式与装饰卡片**。原生支持行内/块级数学公式、彩色信息卡片与多列状态表格，亮/暗色对比度自动保护；具备线性时间与视图预算保护，复杂内容不卡死、不丢尾行。
- **大型分支树管理**。消息下方支持行内切换分支，长按消息或侧边栏会话均可直达「切换分支」面板，支持全文搜索、核心分支筛选、排序、星标收藏、游离节点识别与一键回到主线。
- **数据安全与防丢同步**。官方账号同步改为「手动确认同步」；任何导入、恢复与同步均不静默覆盖已有消息，分歧自动以独立副本或新分支安全保留（带轻量「副本 / 同步」标识且可重命名）。本地数据库支持超长消息分片、一键修复与误删恢复中心。
- **本地备份与导入导出**。支持完整备份（含附件）、定期本机备份、扫描本机备份按时间点恢复、勾选部分对话导出、压缩包导入与链接导入，并对各厂商文件管理器提供容错兜底。
- **多类型附件与自定义 API**。支持图片、PDF、Word（`.docx`）、Excel（`.xlsx`）、TXT 及代码文件解析；内置 DeepSeek 官方接口、兼容 OpenAI 格式的自定义供应商，以及 WorkBuddy 多账号池调度（选号规则、额度感知与限流故障切换）。
- **语音、编辑与分享**。支持按住说话、官方 4 种朗读音色与顶栏快捷朗读开关；支持长消息行内滚动编辑、消息自由框选复制、本轮 Token 与参考费用估算、一键回到底部以及 DS Chat 简洁长图分享。
- **多机型排版与自更新**。内置 MiSans 字体并校准 HyperOS / ColorOS 系统可变字体字重，支持深浅色主题、字号调节与中英文切换；新增「设置 → 检查更新」国内节点一键更新（含 SHA-256 完整性校验与备用链接兜底）。

## 构建

> 说明：当前 `master` 分支保留了 `v4.7.x`（WebView 架构）完整构建工程；`v5.0.0-beta.1` 为全新原生 Android（Kotlin / Gradle）重写版本，待公测稳定进入 `v5.0.0` 正式版后合并至主分支。

构建当前仓库中的 `v4.7.x` 工程需要 JDK 17、Node.js 22 及以上、Android SDK（build-tools 35 与 platform 35）。所有依赖都放在仓库里，不依赖系统级安装。

```powershell
# Android SDK 路径：默认读 ANDROID_HOME / ANDROID_SDK_ROOT，也可显式指定
$env:ANDROID_SDK = 'D:\AndroidToolchain\sdk'

# 签名：默认使用 ~/.android/debug.keystore（androiddebugkey / android）
# 换成自己的密钥：
# $env:KEYSTORE='path/to/release.keystore'; $env:KS_ALIAS='release'; $env:KS_PASS='密码'

powershell -NoProfile -ExecutionPolicy Bypass -File .\build.ps1
```

产物：`DeepSeek-Chat-<版本号>.apk`（版本号见 `web/package.json`）

安装：

```bash
adb install -r DeepSeek-Chat-<版本号>.apk
```

Linux / macOS 下可以继续使用 `assemble.sh`（需要 python3）。

## 项目结构

```
src/smali/            Java 代码（smali 汇编格式）
src/smali_classes2/
src/java/             Android 附件、显示偏好、官方账号、本地备份、分享和来源阅读页
dec2/                 资源与 AndroidManifest
web/src/              可编辑的 React / TypeScript 聊天前端
web/mobile/           手机交互、样式和图标
wicon/                图标矢量
tools/                smali.jar 及其依赖（构建用，已随仓库提供）
tools/dev/            开发期真机调试脚本（不参与构建）
build.ps1             Windows 构建脚本
assemble.sh           Linux / macOS 构建脚本
tests/                离线回归和仅供调试的真机测试音源
```

前端可以单独运行 `npm --prefix web ci --ignore-scripts` 和 `npm --prefix web run build`。构建自动生成带内容哈希的资源及入口，输出到 `web/dist/`，随后被打进 APK，WebView 通过 `file:///android_asset/chat/index.html` 加载。详见 [技术说明](TECHNICAL.md)。

## 许可

见 [LICENSE](LICENSE)。
