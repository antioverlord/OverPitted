# 源码归档说明

本归档包含 OverPitted 的客户端、Electron 主进程、服务端、构建及回归检查脚本，以及构建需要的图片、音频、字体和数据快照。

- 开发环境使用 Node.js 24 和项目固定的 pnpm 12；包含根目录依赖锁定文件，可用 pnpm install --frozen-lockfile 安装依赖。
- 首次运行或打包桌面程序前执行 pnpm exec install-electron 下载对应运行时；仅构建网页或服务端时不需要。
- Windows 用户打包需要 7-Zip，终端应能运行 7z；源码归档脚本也可使用项目依赖中配套的 7-Zip 工具。
- node_modules、构建产物、旧发布包、缓存、Python 字节码和实际服务运行数据不在归档中。
- 本机环境文件、管理员密钥、账户数据、会话、凭据及私人部署笔记不在归档中。
- public/client-config.json 在归档中使用空 serverUrl；部署自己的服务后再配置。
- docs/ubuntu-deploy.md 使用通用部署示例；公开服务器校验测试只使用通用地址与模拟请求。
- 本地原始文件未因归档处理而修改。所有归档文件（除校验清单自身）都列在 SOURCE-MANIFEST.sha256 中。
- 第三方素材说明见 public/THIRD_PARTY_NOTICES.md、素材目录的 SOURCES.md 和 README.md。

常用命令：pnpm dev、pnpm build、pnpm build:desktop、pnpm pack:win、pnpm pack:server。Windows 打包使用项目依赖提供的 Electron 工具链；已包含构建所需素材，Python 素材生成工具不属于普通构建的前置步骤。

Windows 用户产物默认在项目上级目录，名称为 OverPitted-版本-Windows-x64-portable.zip，附同名 .sha256.txt 和解压目录。用户完整解压后运行 OverPitted/OverPitted.exe；release/OverPitted/ 是内部验证目录。

脚本拒绝覆盖已有同版本产物。需要同版本重新构建时，先创建新的项目外目录，再运行 pnpm build:desktop 和 node scripts/distribute-win.mjs --output-root <新目录>。源码归档可使用 node scripts/package-source.mjs --output-root <新目录>；两个脚本的输出目录均需先创建。

服务端升级应先停服备份整个数据目录，包含 game.json、media/ 和密钥；新包校验后解压到全新目录。已有 HTTPS 的普通升级不重复传域名或申请证书。完整流程见 [Ubuntu 部署](docs/ubuntu-deploy.md)，玩家功能见 [使用指南](docs/USER_GUIDE.md)。
