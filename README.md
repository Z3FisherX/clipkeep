# 拾片 · Clipkeep

面向 Apple Silicon Mac 的视频与音频下载工具。复制一条或多条视频链接，点击 **粘贴并下载**，按偏好保存视频、音频或各一份。

本分支在 **0.8.0** 基础上增加快速下载。已发布安装包的功能以对应版本说明为准。

[发行记录](https://github.com/Z3FisherX/clipkeep/releases) · [0.8.0 版本说明](docs/releases/0.8.0.md)

[使用指南](docs/USER-GUIDE.md) · [更新记录](CHANGELOG.md) · [开发与测试](docs/TESTING.md) · [发布流程](docs/RELEASING.md)

## 快速下载

- 工具就绪后，复制链接或分享文案，点击主窗口底部的 **粘贴并下载**。也可以在主输入框粘贴多行，再点击 **开始下载**。
- 在 **设置与帮助 → 快速下载** 里可启用全局快捷键 `Command + Shift + D`。拾片运行时，在其他应用复制链接后直接按快捷键。默认关闭，仅在主动触发时读取剪贴板。
- 每批最多 50 条。符合保存条件的任务逐条加入队列，解析后续链接时即可下载。重复、登录、选集和未知画质在右侧集中处理。暂停的队列需手动继续。

[查看待处理与重复项示例](assets/docs/quick-download-issues.png)

## 功能

- 读取 YouTube、B站、抖音、小红书、X、TikTok、Vimeo、微博、微信视频号，以及公开网页和 MP4/HLS/DASH 来源。
- 兼容播放使用 H.264/AAC 的 MP4/M4A，原编码使用 MKV/MKA；双输出复用下载，成品校验包含完整包扫描与 SHA256。
- 当前区域保留成功、失败和取消结果；立即重试、重新排队、重复记录定位及重启恢复。
- 批量计数、停止、跳过、逐项移除、部分加入队列，以及统一格式与画质。
- 历史搜索、分类目录、日期命名、移动后关联；恢复文件保留期限、磁盘占用与清理选择。
- 后台继续、Dock 进度、完成通知、两种界面密度和键盘操作。
- 抖音、Vimeo、X 的 App 内网页登录及来源选择。
- 微信视频号使用 App 内元宝登录解析分享链接，支持单条及批量队列；登录由用户完成。

实际平台访问受内容权限、地区、登录验证和上游接口变化影响。请保存自己拥有下载权限的内容。

## 安装与使用

| 项目 | 要求 |
| --- | --- |
| 设备 | Apple Silicon Mac（arm64） |
| 系统 | 应用声明 macOS 13.0 起；实际测试范围见版本说明 |
| 下载工具 | App 随附固定版本 yt-dlp |
| 本机工具 | FFmpeg/ffprobe 6+、Node.js 24–26；源码开发使用 Node.js 24 |
| 签名 | 当前发行流程采用本地 ad-hoc 签名 |

从发行记录选择对应 ZIP，或通过下方源码构建生成安装包；解压后进入 `拾片-darwin-arm64` 文件夹，将 `拾片.app` 拖入“应用程序”。首次打开时按 macOS 的来源确认提示操作。

使用 Homebrew 准备本机工具：

```sh
brew install ffmpeg node@24
```

打开 App，在底部 **设置与帮助** 查看工具用途、安装入口和校验结果；已有工具可通过文件选择器指定。首次选择输出格式、画质上限和目录，后续沿用偏好。需要先预览时，粘贴单条链接，点击 **读取视频**，确认后再开始下载。结束的任务保留在 **当前任务**，也可在 **历史** 中检索。

完整的批量、登录、文件恢复和重启操作见 [使用指南](docs/USER-GUIDE.md)。

## 从源码运行

使用 Node.js 24、npm 和 Git，获取源码后执行：

```sh
git clone https://github.com/Z3FisherX/clipkeep.git
cd clipkeep
npm ci
npm run tools:prepare
npm run dev
```

`tools:prepare` 从 yt-dlp 官方 Release 下载固定版本，核对仓库记录的 SHA256；已有相同文件会复用。二进制保存在本地 `vendor/yt-dlp`。

## 开发与检查

```sh
npm run check
npm run test:ui
npm run test:queue-ui
npm run test:quick-ui
npm run test:layout
npm run test:experience-ui
npm run test:recovery-ui
npm run test:acceptance-revisions-ui
```

`check` 覆盖公开文件、依赖审计、TypeScript、ESLint、单元测试与构建；Electron 操作验收在 macOS 上使用隔离数据和本机媒体工具。测试生成的数据位于本地 `evidence/`。

[测试范围与环境](docs/TESTING.md) · [实现说明](docs/IMPLEMENTATION.md) · [贡献约定](CONTRIBUTING.md)

## 构建安装包

```sh
npm run tools:prepare
npm run package
npm run release:archive
```

App 输出到 `release/拾片-darwin-arm64/拾片.app`；ZIP 和 SHA256 清单输出到 `release/`。手动运行 GitHub Actions 的 **Prepare release** 工作流可生成相同工件。

## 本地数据与隐私

任务、历史和偏好保存在应用用户数据目录；媒体写入用户选择的文件夹。Chrome 登录态由用户显式选择，App 网页会话由用户确认授权，按平台隔离。清除会话或退出 App 后结束会话授权。清空历史会同步处理主记录、备份与对应恢复文件；成品保留。恢复文件默认保留 7 天，可在设置中选择保留期限及显式清理。

公开网页请求经过本机网络校验；合成 DNS 环境使用 Cloudflare HTTPS DNS 核实公共 IP，查询内容含域名。技术边界见 [实现说明](docs/IMPLEMENTATION.md)。

## 项目结构

| 目录 | 内容 |
| --- | --- |
| `src/` | React 界面与任务交互 |
| `electron/` | 主进程、下载、队列、存储、会话与网络校验 |
| `shared/` | 类型、平台与通信约定 |
| `tests/`、`scripts/` | 测试、构建、公开文件检查与打包 |
| `vendor/` | 固定工具版本、校验清单与第三方许可 |
| `.github/` | 自动检查、发行工件流程与反馈模板 |

## 许可与反馈

项目原创代码和文档采用 [MIT](LICENSE)。第三方组件按各自许可提供，详见 [第三方声明](THIRD_PARTY_NOTICES.md)。图标生成说明位于 [素材目录](assets/brand/generation.md)。

功能建议和问题反馈使用 [Issues](https://github.com/Z3FisherX/clipkeep/issues)。安全问题的报告范围与处理方式见 [SECURITY.md](SECURITY.md)。后续重点见 [路线图](docs/ROADMAP.md)。
