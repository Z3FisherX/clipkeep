# 平台工具

[tools.json](tools.json) 为打包和应用启动共用的固定清单。仅支持 darwin-arm64、win32-x64。运行 `npm run tools:prepare` 校验并准备本机工具，交叉构建通过 `node scripts/package.mjs --platform win32 --arch x64` 选择对应平台。二进制不提交到仓库。

- [yt-dlp 2026.08.19](https://github.com/yt-dlp/yt-dlp/releases/tag/2026.08.19) 使用官方 [SHA2-256SUMS](https://github.com/yt-dlp/yt-dlp/releases/download/2026.08.19/SHA2-256SUMS)。[旧版清单](yt-dlp.json) 保留供历史引用。
- [Jellyfin FFmpeg 8.1.4-1](https://github.com/jellyfin/jellyfin-ffmpeg/releases/tag/v8.1.4-1) 选用 portable macarm64 和 win64-clang GPL 构建。先核对发行资产摘要，再从归档读取指定文件，分别核对 SHA256，拒绝带 nonfree 配置的构建。
- [Node.js 24.21.0](https://nodejs.org/dist/v24.21.0/SHASUMS256.txt) 使用 macOS arm64 官方压缩包的 bin/node 和 Windows x64 官方 node.exe。macOS 同时校验归档和可执行文件。

更新时从上游独立核对摘要，检查架构和动态库，更新 [许可与来源](licenses/)，并在两平台实际跑媒体与真包回归。正式分发前需提供对应源码和构建说明。随包组件启动前校验原始 SHA256，Developer ID 重签造成摘要变化时需通过应用与工具签名验证。用户自行选择的本机工具按版本检测。
