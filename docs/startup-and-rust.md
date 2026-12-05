# 启动性能与 Rust 迁移评估

本文记录当前 Electron 客户端的启动优化与测量方法，并说明 Rust + Tauri 2 的迁移范围。本次先测量并修复了现有启动瓶颈，完成玩家包回归；测量结果来自同一台 Windows 开发机。项目目前没有完成 Rust 迁移，也没有 Rust 版本的性能数据。

## 已实现的 Electron 启动优化

- 取消窗口显示后固定的 1,200 ms 启动停留。
- 首次揭幕过渡改为 180 ms；普通切页过渡保持原有行为。
- 将赛历、数据、资料、预测、排名、设置这 6 个原先静态导入的页面改为按需加载。新闻、直播、实时计时和抽卡等页面继续按需加载。
- 揭幕前等待当前页面模块加载、布局提交，并在启动期间限制界面操作，避免先露出空白内容再补载页面。
- 页面模块加载失败时解除遮罩并显示重载入口，仍可通过侧栏进入其他页面。

相关实现见 [MainPanel.vue](../src/panel/MainPanel.vue) 和 [PageShutter.vue](../src/panel/PageShutter.vue)。这些改动仍使用 Electron、Vue 与现有本地接口；共享状态的初始化和远程数据加载仍需分别评估。

## 本机测量结果

本次用同一份 Electron 运行时分别加载原玩家包和优化玩家包内的 `resources/app.asar`，每组运行 3 次，每次创建新的独立 profile。没有清空操作系统文件缓存，因此这些结果**不能称为严格冷启动测试**，也不是 Rust 或 Tauri 的加速结果。

| 指标：从启动计时点算起 | 原 ASAR 中位数 | 优化 ASAR 中位数 |
| --- | ---: | ---: |
| 窗口显示 | 390 ms | 348 ms |
| 首屏达到脚本定义的可操作状态 | 2,093 ms | 792 ms |

原 ASAR 的 3 次可操作时间为 2,499 / 2,093 / 2,083 ms；最终优化 ASAR 为 811 / 792 / 748 ms，后者窗口显示时间为 369 / 348 / 329 ms。在这组样本中，可操作时间中位数减少约 62.2%。

可操作状态的判断条件是：新闻页面已存在、导航可用、启动遮罩已隐藏。它不要求远程新闻正文或所有联网数据已经返回。窗口显示时间变化较小，而可操作时间明显缩短，与取消固定停留、缩短首次过渡的改动相符。

以上是本机小样本结果。测试通过开发依赖中的 Electron 加载目标 ASAR，没有直接测量玩家包 `OverPitted.exe` 的真实双击启动路径。它不能代表其他硬件、系统首次运行、杀毒扫描或断网场景，也不用于承诺固定加速倍数。

最终玩家包的 `smoke-distribution` 检查通过 12 组测试；全部 166 张卡片图片读取成功，本地抽卡与存档检查未报错。这些回归验证支持当前 Electron 优化，不构成 Rust 迁移或所有联网来源始终可用的证明。

[启动回归脚本](../scripts/smoke-startup.cjs) 在普通和减少动态效果模式下分别通过延迟显示、按需加载、快速切页和深链检查；[加载失败回归脚本](../scripts/smoke-page-load-failure.cjs) 实际拦截包内新闻、数据模块，确认失败时释放遮罩、侧栏可用，解除拦截后点击重载能够恢复。

## 复现方法

在仓库根目录准备好项目依赖与待测玩家包，然后执行：

```text
node scripts/benchmark-startup.mjs --target <玩家目录> --runs 3
```

将 `<玩家目录>` 替换为包含 `resources/app.asar` 的目录；路径含空格时加双引号。分别对原包、优化包运行同一命令，保持 Electron 版本和测试条件一致。

[benchmark-startup.mjs](../scripts/benchmark-startup.mjs) 调用 [smoke-startup-benchmark.cjs](../scripts/smoke-startup-benchmark.cjs)，把逐次结果、日志、独立 profile 和 `summary.json` 写入 `.cache/startup-performance/` 下的独立目录。每次使用新 profile，不访问玩家现有存档。汇总包括窗口显示、首屏可操作以及两者间隔的中位数；逐次报告还通过 Electron session 采集 JavaScript 资源请求列表，供核对首屏实际请求的模块。

后续应另测玩家可执行文件的真实启动路径，并区分首次运行、后续运行、联网与断网；比较 Rust 原型时也应使用同一可操作判定，单独记录运行时准备和界面初始化耗时。

## Rust + Tauri 2 的可行范围

可以保留现有 Vue 页面、Vite 构建、hls.js / mpegts.js 播放器及独立部署的 Node 在线服务端，把桌面窗口、系统集成与本地服务逐步迁到 Rust。在线账号、预测、排名与云端收藏不需要因为更换桌面壳而整体重写。

但当前 Electron 主进程同时承担窗口管理、静态资源托管和本地 `/f1/*` 服务，并非一个只显示网页的入口。迁移至少涉及以下部分：

| 部分 | 当前行为 | 迁移时需要保留或适配的内容 |
| --- | --- | --- |
| 桌面桥接 | 无边框窗口、单实例、窗口按钮、日志、可见状态通知 | 用 Rust / Tauri 实现，并适配当前 `window.ovp` 调用 |
| 数据与新闻 | F1 抓取、HTML 解析、新闻净化、预测读取、文件与内存缓存 | 保持数据结构、超时、错误处理和离线快照行为 |
| 直播解析 | 直播站接口、网页解析，必要时启动本机 Edge / Chrome 并通过 CDP 观察媒体请求 | 保留解析能力、子进程回收及临时 profile 清理；更换桌面壳不会自动消除外部浏览器依赖 |
| 直播代理 | 改写 HLS 清单和内嵌 URI、转发 Range、持续传输 FLV、播放器断开时取消上游 | 使用流式 HTTP 服务或等效实现，避免把整条直播缓存成一次性 IPC 返回值 |
| 实时计时 | 隔离的原生 `WebContentsView` 嵌入远程页面 | 验证 Tauri 多 webview、缩放布局、导航与权限隔离 |
| 存档与在线连接 | `ovp://app` 下的本地存储与服务端来源校验 | 明确迁移旧存档和新 origin，保持账号与资产一致性 |

Node 专用抓取代码可以暂时封装成按需启动的 sidecar，再逐步改写为 Rust；这仍有 Node 子进程的启动和分发成本，不能据此直接推断性能收益。Tauri 提供了 [Node sidecar 官方方案](https://v2.tauri.app/learn/sidecar-nodejs/)。

## 迁移验收重点

### 直播和实时页面

当前直播代理需要保留上游状态码、`Content-Range`、来源页 Referer、HLS 相对地址与密钥 URI 改写、连续流传输和取消请求行为。在 WebView2 中还需实际验证 HLS / FLV 播放、自动播放、切换来源与页面退出后的资源释放。

实时计时当前使用独立持久分区的原生视图，没有向远程页面暴露应用 preload 或 Node 权限。迁移应保留来源限制、默认拒绝设备权限、外链交给系统浏览器、隐藏时静音、缩放后的位置尺寸、Esc 退出放大，以及加载失败和进程退出处理。

Tauri 2 当前在同一窗口创建多个 child webview 仍需要 `unstable` feature；每窗一个 webview 的独立 `WebviewWindow` 是另一种方案，但会改变现有交互。官方还提示 Windows 同步 command / event handler 中创建 webview 存在死锁风险，需使用异步 command 或独立线程。远程页面的 Tauri 权限应保持最小范围，不能共享主界面的宽泛权限。

- [Tauri Webview API 与 unstable feature](https://v2.tauri.app/reference/javascript/api/namespacewebview/#the-unstable-cargo-feature)
- [Rust WebviewBuilder 与 Windows 已知问题](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewBuilder.html#method.new)
- [远程页面的 capability 权限](https://v2.tauri.app/security/capabilities/#remote-api-access)

### 旧存档与服务端 origin

Electron 的用户数据目录与 WebView2 profile 不能视为可以直接互换。即使沿用相同应用名称或目录，也不等于能够读取原来 `ovp://app` 的 localStorage。Tauri 官方还明确提示，自定义协议的 HTTP / HTTPS 配置改变会导致旧存储不可访问。

迁移应先备份，再显式导出、导入并校验：昵称、主题、声音设置、本机预测、Pitcoins、抽卡收藏与保底、直播来源、官方预测缓存，以及按服务器区分的登录状态和待确认抽卡请求。应沿用现有存档 schema 和校验逻辑；待确认抽卡的请求 ID 涉及幂等重试，不能当普通缓存丢弃。在线账号可设计重新登录流程，但不得用新空存档覆盖既有本机资产。

当前 [server/app.mjs](../server/app.mjs) 允许 `ovp://app` 跨源连接。Tauri 客户端改用新 origin 后，服务端必须允许对应的精确来源，或采用明确设计的原生请求桥接。验收应覆盖登录、预测提交、余额同步、抽卡重试与切换账号，确认没有来源拒绝、串号或重复扣款。

- [WebView 数据目录配置](https://v2.tauri.app/reference/config/#datadirectory)
- [HTTP / HTTPS scheme 与存储警告](https://v2.tauri.app/reference/config/#usehttpsscheme)
- [Webview profile 隔离](https://docs.rs/tauri/latest/tauri/webview/struct.WebviewBuilder.html#method.profile_identifier)

## 构建环境与分发条件

本次开发机检查未发现 `rustc`、`cargo` 和 MSVC 构建工具链，已有 WebView2。本次没有安装 Rust 工具链，也没有编译或测量 Rust / Tauri 版本。

Windows 开发需要 Rust MSVC 工具链、Microsoft C++ Build Tools 的 C++ 桌面开发组件和 WebView2。保留 Vue / Vite 时仍需要 Node 构建前端；制作 MSI 还涉及 Windows 的 VBSCRIPT 可选功能。详见 [Tauri Windows 前置条件](https://v2.tauri.app/start/prerequisites/#windows)。

用户运行时依赖 WebView2。安装器默认可在缺失时联网下载；完全离线分发则需选择离线安装器或固定运行时。官方给出的附加体积约为 127 MB 和 180 MB，实际以所选版本为准，因此不能把 Tauri 一概描述成没有运行时依赖的小型单文件程序。详见 [WebView2 分发选项](https://v2.tauri.app/distribute/windows-installer/#webview2-installation-options)。

本次已通过测量定位并修复现有 Electron 启动瓶颈，无需为这项优化全面重写项目。后续 Tauri 原型应先验证实时视图、媒体流、存档与在线接口，再比较相同条件下的启动时间、内存和包体积。是否继续迁移由这些结果决定，而不是预先承诺某个加速倍数。
