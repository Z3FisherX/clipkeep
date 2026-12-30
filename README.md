# <img src="assets/brand/clipkeep-mark-128.png" width="32" height="32" alt="" /> 拾片 · Clipkeep

拾片 1.0 在 Apple Silicon Mac 和 Windows x64 上保存视频、提取音频，也能把一条来源同时保存为两份。支持 YouTube、B 站、抖音、小红书、X、TikTok、Vimeo、微博、微信视频号和部分公共网页、MP4、HLS、DASH 链接。

[发行列表](https://github.com/Z3FisherX/clipkeep/releases) · [1.0 版本说明](docs/releases/1.0.0.md) · [使用指南](docs/USER-GUIDE.md)

## 安装与首次打开

在发行列表核对版本、平台、签名说明和 SHA256。1.0 的本地构建与已公开版本可能不同。macOS 解压 `mac-arm64` 包并将拾片拖入「应用程序」。Windows 解压 `win-x64` 包，在完整目录内启动拾片.exe。首次打开会检查随附的四个工具，确认保存目录后即可使用。

## 从一条链接开始

1. 复制链接，点 **粘贴并下载**。也可将链接拖入输入框，点 **预览选项** 选择清晰度、编码、字幕和时间片段。
2. 选择视频、纯音频或双份。兼容 MP4 使用 H.264 和 AAC，4K、2K、60fps 能否选择取决于来源。保留 VP9 或 AV1 可选原编码 MKV。音频支持 M4A、320 kbps MP3、FLAC。
3. 多条分享文案可一次粘贴，最多 50 条。YouTube 列表和 B 站多 P 可勾选。**仅加入队列** 会等待手动启动。默认同时下载两条，可设 1–3 条。
4. 在 **需处理** 中解决授权、重复和网络中断。在 **已完成** 中搜索、播放或定位文件。偏好设置可调整代理、主题、保存规则和缓存期限。

## 数据与隐私

只下载有权保存的内容。全局快捷键默认关闭，仅主动触发才读取剪贴板。抖音、Vimeo、X 和微信元宝使用隔离的临时网页会话。授权后，视频号分享链接会发送给腾讯元宝解析。Windows 优先用应用内网页会话。更换链接会关闭 Chrome 授权。

本地历史包含来源、标题、成品路径与校验信息。清空历史和备份会保留成品。公开分享诊断前请自行核对内容。详见 [微信视频号说明](docs/WECHAT-INTEGRATION.md) 和 [实现说明](docs/IMPLEMENTATION.md)。

## 开发与打包

使用 Node.js 24，在目标平台执行以下命令。

```sh
npm ci
npm run tools:prepare
npm run check
npm start
```

`npm run package` 会在构建时校验工具，`node scripts/packaged-smoke.mjs` 验收本机安装包，`npm run release:archive` 生成 ZIP 和校验清单。测试数据隔离、平台差异和签名要求见 [测试说明](docs/TESTING.md) 与 [发布流程](docs/RELEASING.md)。

[贡献约定](CONTRIBUTING.md) · [更新记录](CHANGELOG.md) · [路线图](docs/ROADMAP.md)

## 许可与反馈


项目原创代码和文档采用 [MIT](LICENSE)，第三方组件见 [第三方声明](THIRD_PARTY_NOTICES.md)。图标可查阅 [素材来源](assets/brand/generation.md)。

功能建议和使用问题可提交到 [Issues](https://github.com/Z3FisherX/clipkeep/issues)。安全问题请参考 [安全报告说明](SECURITY.md)。
