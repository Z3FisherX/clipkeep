# 测试与自动检查

## 环境

使用 Node.js 24 与 `npm ci` 安装锁定依赖。目标环境为 Apple Silicon macOS 和 Windows x64。执行 `npm run tools:prepare` 准备工具。

类型检查与构建采用 TypeScript 7.0.2，通过 `@typescript/native` 别名安装；`typescript` 指向官方 `@typescript/typescript6` 兼容包，为 ESLint 提供 TypeScript 6 编译器 API。该组合遵循 [TypeScript 官方并行安装说明](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-60)，`tsc` 使用版本 7，`tsc6` 使用兼容版本。`@types/node` 更新至 26.6.6，运行验收使用 Node.js 24 与 Electron 45 内置的 Node.js 24。

## 检查入口与通过条件

| 入口 | 覆盖范围 | 通过条件 |
| --- | --- | --- |
| `npm run check:public` | Git 已跟踪及待提交文件 | 文件范围、大小、个人路径与常见凭据模式检查通过 |
| `npm run audit:dependencies` | 全部锁定依赖 | 高危及严重级别审计通过 |
| `npm run typecheck` | 主进程、界面、共享约定和测试 | TypeScript strict 通过 |
| `npm run lint` | 项目源码与脚本 | ESLint 零警告 |
| `npm test` | 来源、网络、媒体、存储、任务与恢复 | 所有测试通过；播放列表边界测试使用真实 ffprobe |
| `npm run build` | React 与 Electron | 两端构建成功 |
| `npm run test:ui` | 单条下载、格式、取消、重试及工具状态 | Electron 流程完成、媒体校验通过 |
| `npm run test:quick-ui` | 快速粘贴、多行、快捷键、异常、选档及恢复 | 隔离剪贴板和模拟平台。每轮主动触发一次，真实媒体生成并验证，暂停时不自动唤醒 |
| `npm run test:flow-ui` | 65 条历史翻页、搜索、清空片段、独立启动、失效目录恢复 | 每页从首条开始，指定任务完成，手动等待任务不启动 |
| `npm run test:queue-ui` | 批量、队列、历史、偏好与重启恢复 | 状态、文件与持久化断言通过 |
| `npm run test:batch-ui` | 批量重读与来源恢复 | 重读失败清除旧准备结果，重新读取成功后恢复入队 |
| `npm run test:layout` | 窗口、长标题、长队列及模态 | 控件可达、页面尺寸与窗口匹配 |
| `npm run test:access-ui` | 登录会话、授权、平台隔离和来源恢复 | 隔离测试会话断言通过 |
| `npm run test:wechat-ui` | 元宝手动授权、单条、批量、过期重登及清除 | Electron 内存会话隔离、媒体输出和状态通过 |
| `npm run test:wechat-media` | 视频号适配器与真实下载/媒体工具 | MP4/M4A/双输出及取消后的 Range 续传通过 |
| `npm run test:media` | 真实 yt-dlp、FFmpeg、ffprobe 与本地 HTTP | 真实产物与下载调用断言通过 |
| `npm run test:platform-media` / `test:expansion-media` | 平台格式、静音、流媒体与恢复 | 对应媒体和网络边界断言通过 |

`npm run check` 顺序执行公开文件检查、依赖审计、类型、Lint、单元测试和构建。源码导出的目录需初始化 Git 后执行公开文件检查。

## 1.0 专项验收

- 在构建后运行表内所有命令及下方用户体验验收。补充 `npm run test:platform-ui` 和 `npm run test:expansion-ui`，检查平台识别、切换链接清除授权、静音视频、多媒体条目与三种输出模式。
- `tests/compatibility-v1.test.ts`、`tests/concurrency.test.ts` 验证旧数据、扩缩容、单项暂停、退出恢复、会话撤销与重检状态。Windows 原生的会话传递测试须在 Windows 执行，其他平台上的跳过不算通过。
- `tests/media-v1.test.ts` 生成真实 VP9/Opus 样本，校验 MP4、MKV、M4A、MP3、FLAC、封面、内封与外挂字幕、裁剪时长和文件身份。按本机优先使用 vendor 工具。用 `node --import tsx scripts/access-cookie-media.ts` 和 `node --import tsx scripts/access-paired-media.ts` 验证合成会话的域名边界与配对媒体传递。
- `test:batch-ui` 验证 B 站和 YouTube 只加入勾选项，`test:layout` 覆盖拖入链接、浅深色、长标题、10 条任务、搜索和 820×640 到 1280×850 的窗口。测试模式使用隔离目录、模拟网站与真实本地工具。
- 完成 `npm run package` 后执行 `node scripts/packaged-smoke.mjs`。即使传入模拟标志也必须显示真实引导，随包工具摘要或签名验证通过，渲染器没有 Node 访问权。交叉构建只能证明生成了目标包，原生启动与退出、窗口按钮、通知、文件操作和会话清理需要在对应系统验证。
- `npm run release:archive` 需在签名和 ZIP 预检通过后产出 SHA256SUMS。解压后复核组件与应用身份。公开发行还需正式签名验收。

## GitHub Actions

`CI` 在 main 推送、Pull Request 和手动触发时运行，使用 `macos-15` arm64 和 `windows-latest` x64 矩阵、Node 24 和随包媒体工具。检查后执行基础下载、队列、批量重读与布局验收。工作流以只读仓库权限运行，Actions 固定到提交 SHA，Dependabot 跟进依赖更新。

`Prepare release` 手动触发，执行相同检查和界面验收，再打包、核验安装包、生成 ZIP 与 SHA256 工件。工作流具体步骤见 `.github/workflows/`。

## 数据和证据

测试使用独立临时目录及本地生成媒体，`evidence/` 存放运行证据。证据记录命令、退出码、摘要、日志以及对应源码和配置状态。共享媒体服务输入保持一致时可复用验证；新修改执行受影响入口。

实际平台探测命令 `probe:platforms` 和 `probe:expansion` 使用公网来源，其结果与当时网络、账号权限及平台响应有关。日常 CI 采用受控来源。


## 用户体验验收

- `npm run test:experience-ui`：结果、重试、重复定位、批量控制、工具准备、元宝返回、两种密度与三尺寸布局。
- `npm run test:recovery-ui`：后台生命周期、Dock/休眠资源、成品删除选择、复用恢复、移动关联、备份清理及批量授权返回。
- `npm run test:experience-media`：真实 VP9/Opus 原编码 MKV/MKA、兼容转换、双输出复用、取消恢复与完整校验。
- `npm run check:signing`：本机与 Developer ID 配置，以及发行身份/profile 的必填约束。
- `node scripts/verify-experience.mjs`：记录源码/依赖指纹、命令、退出码和日志。
- `tests/user-experience.test.ts`、`tests/maintenance.test.ts`：事务、幂等、保留期限、硬链接、关联校验、工具缓存与升级安全。

历史验收记录见 [范围决策表](USER-OPTIMIZATION-20261103.md)。

独立验收 R01–R06 回归：`tests/acceptance-revisions.test.ts` 覆盖部分成果校验、混合状态排序、首次升级及失败恢复；`npm run test:acceptance-revisions-ui` 覆盖排序边界、并行设置读取及清理刷新、批量输入恢复和逐项移除。
