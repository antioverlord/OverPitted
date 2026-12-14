# Ubuntu 部署

1.1.9 可复用 1.1.8 的完整图库。首次安装请从 [v1.1.8 发布页](https://github.com/antioverlord/OverPitted/releases/tag/v1.1.8) 下载 overpitted-cards-0efb16d43bad.tar.gz 和同名校验文件。更新前备份完整数据目录，升级后确认网页预测和在线重复卡返还。

本说明使用示例域名和占位主机名。请替换为自己的服务器与账户，管理员密钥、玩家数据和本机部署笔记不包含在源码包中。

## 构建与上传

在 Windows 开发电脑安装 Node.js 24 和 pnpm 12；生成 Windows 用户包还需要安装 7-Zip，并确保终端能运行 `7z`。在项目目录构建服务端包：

```sh
pnpm install --frozen-lockfile
pnpm pack:server
```

服务端代码包默认不含卡图。首次部署需同时下载与 `public/card-assets-manifest.json` 匹配的完整卡图资源包；已有完整本地卡图库时，可运行 `pnpm pack:cards` 生成。卡图资源包位于 `release/cards/overpitted-cards-<revision 前 12 位>.tar.gz`，附 `.sha256` 校验文件和完整 `.manifest.json` 清单。保留清单供后续生成增量包。也可用 `pnpm pack:server --include-card-assets` 生成包含全部卡图的服务端包，此时首次安装无需另传卡图包。

上传 `release/server/overpitted-ubuntu.tar.gz`、同名 `.sha256`，以及首次部署需要的卡图资源包及其校验文件。超过 GitHub 单附件大小限制时，下载并上传该归档的全部 `.001`、`.002` 等分卷，以及 `.parts.sha256`、`.parts.json` 和原包 `.sha256` 文件。各卷为 1500 MiB（最后一卷可更小），保留原包字节及卡图画质；`.parts.json` 记录顺序、大小和原包/分卷 SHA256。

分卷须放在同一目录，先逐卷校验，全部显示 `OK` 后按清单顺序二进制合并。以下为卡图包两卷示例，将 `xxxxxxxxxxxx` 替换为实际文件名中的 revision；更多分卷须继续追加：

```sh
card_archive=overpitted-cards-xxxxxxxxxxxx.tar.gz
sha256sum -c "$card_archive.parts.sha256"
cat "$card_archive.001" "$card_archive.002" > "$card_archive"
```

首次部署时，在上传目录校验代码包与完整卡图包，确认均输出 `OK` 后才继续。每次使用全新目录解压，代码包与卡图包须解压到同一目录；不要直接解压到程序安装目录 `/opt/overpitted`：

```sh
card_archive=overpitted-cards-xxxxxxxxxxxx.tar.gz
sha256sum -c overpitted-ubuntu.tar.gz.sha256
sha256sum -c "$card_archive.sha256"
deployment_dir="$(mktemp -d "$PWD/overpitted-deploy-XXXXXX")"
tar -xzf overpitted-ubuntu.tar.gz -C "$deployment_dir"
tar -xzf "$card_archive" -C "$deployment_dir"
sudo bash "$deployment_dir/overpitted/server/deploy/install.sh"
```

卡图包解压后位于 `overpitted/card-assets/`，其中 `cards/` 是图片，`manifest.json` 是清单。使用带卡图的完整服务端包时，可省略上述卡图包校验与解压两行。

安装需要服务器能访问 apt、Node.js 和 npm 软件源。脚本安装 Node.js 24，程序位于 `/opt/overpitted`，持久化数据位于 `/var/lib/overpitted`；默认只监听 `127.0.0.1:5185`。检查服务：

```sh
sudo systemctl is-active overpitted
curl -fsS http://127.0.0.1:5185/api/health
```

应分别返回 `active` 和包含 `"ok":true` 的 JSON。失败时先检查安装终端的报错，再运行 `sudo systemctl status overpitted --no-pager` 和 `sudo journalctl -u overpitted -n 60 --no-pager`；安装中途失败可能留下停止的服务，不能仅凭安装命令已执行就认定部署成功。

## 后台与正式入口

先通过自己的 SSH 隧道访问后台，例如 `ssh -N -L 15185:127.0.0.1:5185 user@your-server`，再访问 `http://127.0.0.1:15185/?page=admin`。管理员密钥由首次启动生成，位于服务器数据目录的 `admin-key.txt`；只在自己的后台使用。

首次配置正式入口时，先完成自己的域名解析及 HTTPS 条件，再运行 `sudo bash "$deployment_dir/overpitted/server/deploy/install.sh" predict.example.com your@email.example`，将示例域名与邮箱替换为自己的信息。已有 HTTPS 的程序升级无需再次传入域名和邮箱。

验证服务后，在开发电脑配置并构建玩家端：

```sh
pnpm client:verify https://predict.example.com
pnpm client:server https://predict.example.com
pnpm exec install-electron
pnpm pack:win
```

用户产物默认在项目上级目录：`OverPitted-版本-Windows-x64-portable.zip`、同名 `.sha256.txt` 及对应解压目录。小包分发 ZIP 和校验文件；大包分发全部 `.001`、`.002` 等分卷、`.parts.sha256`、`.parts.json` 和原包校验文件。玩家把全部分卷放在同一目录，用 7-Zip 打开 `.001` 并完整解压，Windows 内置解压不支持这些分卷。运行 `OverPitted/OverPitted.exe`，保留同目录全部运行时文件。

同版本产物不会被覆盖。需要重建同版本时，创建一个新的项目外目录，然后指定 `--output-root`：

```sh
pnpm build:desktop
mkdir ../overpitted-release-next
node scripts/distribute-win.mjs --output-root ../overpitted-release-next
```

示例目录名可自行更换，需提前创建且不能位于项目内部。更新连接地址后必须重新打包，配置命令不会改写已有 ASAR 或 ZIP。`release/OverPitted/` 为内部验证目录，玩家分发使用专用 ZIP。

## 更新与备份

升级前停止服务，备份完整 `/var/lib/overpitted`，包括 `game.json`、`media/` 上传图片、管理员密钥和其他数据文件。以下命令使用独立备份文件，并在备份结束时恢复服务：

```sh
sudo bash -c 'set -e; umask 077; install -d -m 0700 /var/backups/overpitted; systemctl stop overpitted; trap "systemctl start overpitted" EXIT; tar -czf "/var/backups/overpitted/data-$(date -u +%Y%m%dT%H%M%SZ).tar.gz" -C /var/lib overpitted'
```

把备份另存一份到服务器之外。仅更新代码时，上传新代码包、校验 SHA256，并按前面的 `mktemp` 步骤将代码包解压到全新目录，执行不带域名和邮箱参数的安装命令；安装会复用服务器已有卡图，不必重新上传。卡图有变化时，另上传匹配的完整或增量资源包并解压到同一新目录。增量包可用 `pnpm pack:cards --baseline <旧卡图包的完整 .manifest.json>` 生成，文件名为 `overpitted-cards-delta-<旧 revision 前 12 位>-<新 revision 前 12 位>.tar.gz`。安装会短暂重启服务；程序文件更新，持久化数据保留。同一数据目录只运行一个服务进程。

已有 HTTPS 时，保留现有 Nginx 与证书配置，只将站点代理 `location /` 中的 `client_max_body_size` 调整为 `3m`，以容纳小于 1 MB 图片的 Base64 JSON 上传。执行 `sudo nginx -t && sudo systemctl reload nginx` 验证并重载；普通升级不要重复传域名运行证书配置步骤。没有 Nginx、仅用 SSH 隧道测试时无需此项。

运行数据、密钥和备份不要上传 GitHub。更多功能和环境变量见 [多人服务说明](multiplayer.md)、[玩家资产与图片](server-assets.md) 与 [服务端说明](../server/README.md)；玩家操作见 [使用指南](USER_GUIDE.md)。
