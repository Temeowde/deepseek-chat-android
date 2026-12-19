# DeepSeek Chat

DeepSeek Chat（DS Chat）是一款非官方 DeepSeek Android 客户端。从 **5.0** 开始彻底告别 WebView 聊天界面，全面改用纯原生 Android（Kotlin，125 个源码文件、约 4.3 万行代码）重写；保留官方账号手动同步、本地防丢备份与恢复、自定义 API 与多音色朗读，并带来原生 LaTeX 公式与装饰卡片引擎、大型分支树管理、离线多格式文档解析（含 PDF / Word / PPT / Excel）、聊天记录找回中心、WorkBuddy 多账号额度池与应用内自更新。

## 下载

**[下载 v5.0.0-beta.1 APK（全原生公测版）](https://github.com/Temeowde/deepseek-chat-android/releases/download/v5.0.0-beta.1/DeepSeek-Chat-5.0.0-beta.1.apk)** · [v4.7.2（旧版 WebView 稳定版）](https://github.com/Temeowde/deepseek-chat-android/releases/download/v4.7.2/DeepSeek-Chat-4.7.2.apk) · [所有版本](https://github.com/Temeowde/deepseek-chat-android/releases) · [更新记录](CHANGELOG.md)

支持 Android 8.0 及以上（`arm64-v8a` / `armeabi-v7a`，安装包约 9.9 MB）。可直接覆盖旧版 3.x / 4.x 并无损自动迁移本地数据（**不修改或删除旧版 `app_webview`，保留完整回滚退路**）。公测期间建议升级前先在「设置 → 数据管理」导出或备份一次重要对话。

> 登录官方账号只用于手动同步官方会话历史。发送消息走 DeepSeek 开放平台、WorkBuddy 或自定义服务商，在「设置 → 数据管理 → 自定义 API」中配置。

## 主要功能

- **纯原生架构与高刷性能**。日常聊天彻底脱离 WebView，告别老机型白屏与渲染进程崩溃；通过 SQLite v11 覆盖索引、16 会话 LRU 尾窗快照缓存、24 视图子树复用与静默预热，数万条消息的超长对话毫秒级秒切，120Hz 推拉侧边栏零掉帧。平板/折叠屏/宽屏分屏支持双栏自适应。
- **原生 LaTeX 公式与装饰卡片**。基于 AndroidMath 渲染行内/块级数学公式，并内置原生装饰性 LaTeX 卡片引擎（彩色圆角卡片、多列信息面板与状态表格），亮/暗色对比度自动保护；线性 O(N) 扫描防卡死，超预算无损降级保留完整尾行。
- **大型分支树管理与 5 秒撤回**。顶栏标题、消息长按、侧栏菜单、行内 `< 1 / N >` 多入口直达分支面板，支持按最新时间 / 消息最多排序、默认折叠单轮重试、分支内全文搜索与共享祖先折叠、最近切换记录页；切换或编辑隐藏 ≥20 条后续记录时弹出 5 秒撤回胶囊。
- **数据安全、找回中心与防丢同步**。官方同步改为「设置 → 账号管理」手动确认，双边续聊自动分流为独立会话，侧栏支持「最近新增」分组与彩色「副本 / 续聊」标签（可重命名移除）。新增「聊天记录找回（Beta）」：删除/清空/修改前自动留事务副本（恢复生成新对话不覆盖）、一键检查异常修复、导出不含聊天正文的脱敏结构排查包。
- **本地备份、导入导出与链接导入**。2 分钟增量备份链仅轮换本安装写入且 SHA-256 指纹未变的旧文件（绝不删旧版 4.x/3.x 备份），消息骤降与缺原件自动保护旧链；支持勾选部分对话导出、ZIP 导入、粘贴链接直接下载导入（上限 256 MB）与跨厂商文件管理器兜底。
- **离线多格式附件与跨渠道联网**。按真实魔数离线解析图片、PDF、Word（`.docx`）、PPT（`.pptx`）、Excel（`.xlsx`）、TXT 及代码（多编码自动探测），多文档 100 万 token 预算智能节选；跨渠道支持智能联网搜索与公开网页链接直读（防 SSRF），配来源抽屉与引用角标。
- **自定义 API 与 WorkBuddy 多账号池**。内置 27 家常见第三方 API 预设（支持拉取模型与局域网免 Key）；WorkBuddy 升级多账号额度池，提供 AndroidKeyStore 加密金库、8 级临期优先/手动排序、积分保底线、发包前自动换号与出流后防重扣、批量刷新/签到与 30 条活动记录。
- **语音、裁剪、选段长图与自更新**。支持按住说话（46 段实时声纹光幕 + 双协议 ASR）、顶栏自动朗读开关与 4 音色流体选择器、最近 24 张照片条、全屏原生裁剪与「去提问」、长消息防跳光标内联编辑、跨段落自由选字与选段长图、流式编码超长 PNG 分享（DS Chat 品牌栏）、HyperOS 可变字体字重校准，以及国内节点一键检查更新（SHA-256 校验与防降级）。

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
