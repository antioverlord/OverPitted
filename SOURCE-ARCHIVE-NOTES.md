# 源码归档说明

本归档包含 OverPitted 的客户端、Electron 主进程、服务端、构建及回归检查脚本，以及音频、字体、非卡图图片和数据快照。

默认源码归档不包含 public/cards 下的 WebP、PNG、JPG、JPEG、GIF、AVIF 卡图。要运行或构建含完整离线卡图的版本，须先下载独立卡图资源包并恢复到 public/cards。 卡图来源文档、其他非图片文件和 public/card-assets-manifest.json 完整清单均保留。

- 开发环境使用 Node.js 24 和项目固定的 pnpm 12；包含根目录依赖锁定文件，可用 pnpm install --frozen-lockfile 安装依赖。
- 首次运行或打包桌面程序前执行 pnpm exec install-electron 下载对应运行时；仅构建网页或服务端时不需要。
- Windows 用户打包需要 7-Zip，终端应能运行 7z；源码归档脚本也可使用项目依赖中配套的 7-Zip 工具。
- node_modules、构建产物、旧发布包、缓存、Python 字节码和实际服务运行数据不在归档中。
- 本机环境文件、管理员密钥、账户数据、会话、凭据及私人部署笔记不在归档中。
- public/client-config.json 在归档中使用空 serverUrl；部署自己的服务后再配置。
- docs/ubuntu-deploy.md 使用通用部署示例；公开服务器校验测试只使用通用地址与模拟请求。
- 本地原始文件未因归档处理而修改。所有归档文件（除校验清单自身）都列在 SOURCE-MANIFEST.sha256 中。
- 超过 GitHub 单附件限制时保留本地完整归档，并按每卷 1500 MiB 生成 .001、.002 等分卷；不重编码图片，拼回后与原包字节一致。.parts.sha256 校验各卷，.parts.json 记录合并顺序、字节数和原包/分卷 SHA256。
- 下载全部分卷到同一目录，在 Windows 使用 7-Zip 打开 .001 并解压；Windows 内置解压不支持此格式。Linux 先用 sha256sum -c 对 .parts.sha256 校验，全部 OK 后用 cat 按 .parts.json 顺序合并，再校验原包 SHA256 并解压。
- 第三方素材说明见 public/THIRD_PARTY_NOTICES.md、素材目录的 SOURCES.md 和 README.md。

## 恢复独立卡图资源

以下步骤适用于默认源码包或从 Git 检出的源码；使用已含完整卡图的归档可直接运行构建命令。

下载与 public/card-assets-manifest.json 匹配的完整卡图包 overpitted-cards-<revision 前 12 位>.tar.gz，校验同名 .sha256 后解压；如有分卷，先按上面的说明校验并合并。然后在项目目录运行 pnpm assets:restore <解压后的 overpitted/card-assets 目录>。该命令校验清单并恢复图片；也可将其中的 cards/ 内容复制到项目的 public/cards/。请保留源码包中的卡图来源文档。

资源包的 manifest.json 及同包附带的 .tar.gz.manifest.json 都是完整卡图清单。更新卡图时可用 pnpm assets:restore 应用匹配的增量资源包；新环境先恢复完整包，再应用后续增量。已有完整本地卡图库时，pnpm assets:manifest 更新清单，pnpm pack:cards 生成完整包，pnpm pack:cards --baseline <旧完整清单> 生成增量包。

恢复完整卡图后可使用 pnpm dev、pnpm build、pnpm build:desktop、pnpm pack:win 构建含离线卡图的版本。桌面构建另需 Python 3 和支持 WebP 的 Pillow，见 docs/card-assets.md。服务端代码包用 pnpm pack:server 生成，默认不带卡图。首次部署将代码包和完整卡图包解压到同一新建目录再运行安装脚本，后续代码升级复用服务器已有卡图。

Windows 用户产物默认在项目上级目录，名称为 OverPitted-版本-Windows-x64-portable.zip，附同名 .sha256.txt 和解压目录。用户完整解压后运行 OverPitted/OverPitted.exe；release/OverPitted/ 是内部验证目录。

脚本拒绝覆盖已有同版本产物。需要同版本重新构建时，先创建新的项目外目录，再运行 pnpm build:desktop 和 node scripts/distribute-win.mjs --output-root <新目录>。源码归档可使用 node scripts/package-source.mjs --output-root <新目录>；如需源码包同时包含本地卡图，追加 --include-card-assets。两个脚本的输出目录均需先创建。

服务端升级应先停服备份整个数据目录，包含 game.json、media/ 和密钥；新包校验后解压到全新目录。已有 HTTPS 的普通升级不重复传域名或申请证书。完整流程见 [Ubuntu 部署](docs/ubuntu-deploy.md)，玩家功能见 [使用指南](docs/USER_GUIDE.md)。
