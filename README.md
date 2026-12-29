# <img src="assets/brand/clipkeep-mark-128.png" width="32" height="32" alt="" /> 拾片 · Clipkeep

复制一条或多条链接，在 Mac 上批量保存视频、提取音频，或同时保存两种格式。

**[下载拾片 0.9.0（Apple Silicon）](https://github.com/Z3FisherX/clipkeep/releases/download/v0.9.0/Clipkeep-0.9.0-mac-arm64.zip)**

[SHA256 校验清单](https://github.com/Z3FisherX/clipkeep/releases/download/v0.9.0/SHA256SUMS.txt) · [版本说明](docs/releases/0.9.0.md) · [使用指南](docs/USER-GUIDE.md) · [全部发行版本](https://github.com/Z3FisherX/clipkeep/releases)

## 安装

适用于 Apple Silicon Mac，系统需为 macOS 13 或以上。

1. 解压 ZIP，进入 `拾片-darwin-arm64` 文件夹，将 `拾片.app` 拖入「应用程序」。
2. 打开拾片。安装包采用本地 ad-hoc 签名，未经过 Apple 公证。如遇 macOS 来源确认，核对下载来源后按系统提示操作。
3. 打开 **设置与帮助** 查看工具状态。App 随附 yt-dlp，本机需安装 FFmpeg 和 ffprobe 6 或以上版本，以及 Node.js 24–26。准备好工具后点击 **重新检测**，再选择保存目录、输出格式和默认清晰度。

如果已安装 Homebrew，可用下面的命令准备工具。

```sh
brew install ffmpeg node@24
```

## 保存视频和音频

| 想做什么 | 如何操作 |
| --- | --- |
| 下载刚复制的链接 | 主输入框为空时，点击 **粘贴并下载**。剪贴板可以是链接或分享文案。 |
| 下载已粘贴的链接 | 在主输入框粘贴一条或多条链接，点击 **开始下载**。每批最多 50 条，符合条件的条目边读取边入队。 |
| 先预览一条 | 粘贴单条链接，点击 **读取视频**，选好视频、格式和清晰度后点击 **开始下载**。 |
| 逐项调整多条链接 | 点击 **批量添加**，逐项选择条目、格式和画质，再加入队列。 |
| 在其他应用发起下载 | 拾片运行时，可在 **设置与帮助 → 快速下载** 启用 `Command + Shift + D`。默认关闭，仅在主动触发时读取剪贴板。 |
| 继续队列或找回成品 | 在 **当前任务** 查看进度。暂停、未启动或重启后待恢复的任务，可点击 **继续队列**。已完成的任务重启后仍可在 **历史** 中查看。 |

点击 **查看待处理与重复项**，可处理重复链接、登录、选集和待确认画质。未入队的待处理条目请在退出前确认。

<details>
<summary>查看待处理与重复项示例</summary>

![拾片的待处理与重复项列表](assets/docs/quick-download-issues.png)

</details>

### 支持的来源与格式

支持 YouTube、B站、抖音、小红书、X、TikTok、Vimeo、微博和微信视频号，也可读取公开网页及 MP4、HLS、DASH 链接。抖音、Vimeo 和 X 支持应用内网页登录。

兼容播放使用 MP4（H.264 视频、AAC 音频）或 M4A（AAC 音频），保留原编码使用 MKV 或 MKA。

### 微信视频号

1. 粘贴已发布普通视频的 `https://weixin.qq.com/sph/...` 分享链接或包含链接的分享文案。
2. 展开 **登录与访问**，点击 **打开元宝登录**。在腾讯元宝页面登录后，点击工具栏的 **使用此会话**，允许拾片把分享链接发给腾讯元宝获取预览。
3. 点击 **返回拾片** 后会自动读取。若未显示预览，再点击 **读取视频**。选好格式和清晰度后，点击 **开始下载**。

同一次运行期间，可以为多条视频复用元宝会话。可在 App 中清除网页会话，退出拾片也会结束本次授权。已入队的任务保留，恢复时按提示重新授权。

## 遇到问题

- 工具未就绪时，在 **设置与帮助** 核对版本和路径，准备好工具后重新检测。
- 队列暂停时，点击 **继续队列**。任务提示需要授权或来源已过期时，点击 **重新准备来源**，按提示更新链接或重新登录。
- 遇到待确认的画质或条目，打开 **查看待处理与重复项**。按提示选集或确认使用原始画质。需要手动选画质时，点击 **转到单条设置**。

内容权限、地区限制和平台接口变化会影响读取。请仅保存自己有权下载的内容，受保护的内容请使用平台提供的播放或离线功能。

## 数据与隐私

媒体写入你选的文件夹，任务、历史和偏好保存在应用本地。网页会话按平台隔离，使用 Chrome 登录态需主动选择。清空历史会清理相应的备份和恢复文件，保留成品和等待中的任务。恢复文件默认保留 7 天，可在设置中调整。

遇到本机 DNS 返回模拟地址等情况，拾片会用 Cloudflare DNS 核实公开网页域名的公网地址。详见 [实现说明](docs/IMPLEMENTATION.md)。

## 开发与打包

使用 Node.js 24、npm 和 Git。

```sh
git clone https://github.com/Z3FisherX/clipkeep.git
cd clipkeep
npm ci
npm run tools:prepare
npm run dev
```

提交前运行 `npm run check`，其中包括依赖审计、类型检查、单元测试和构建。快速下载界面可用 `npm run test:quick-ui` 验证，其他 Electron 回归入口见 [测试说明](docs/TESTING.md)。

```sh
npm run package
npm run release:archive
```

安装包和校验清单位于 `release/`。[发布流程](docs/RELEASING.md) · [贡献约定](CONTRIBUTING.md) · [更新记录](CHANGELOG.md) · [路线图](docs/ROADMAP.md)

## 许可与反馈

项目原创代码和文档采用 [MIT](LICENSE)，第三方组件见 [第三方声明](THIRD_PARTY_NOTICES.md)。图标可查阅 [素材来源](assets/brand/generation.md)。

功能建议和使用问题可提交到 [Issues](https://github.com/Z3FisherX/clipkeep/issues)。安全问题请参考 [安全报告说明](SECURITY.md)。
