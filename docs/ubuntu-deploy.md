# Ubuntu 部署

本说明使用示例域名和占位主机名。请替换为自己的服务器与账户，管理员密钥、玩家数据和本机部署笔记不包含在源码包中。

## 构建与上传

在 Windows 开发电脑安装 Node.js 24 和 pnpm 12；生成 Windows 用户包还需要安装 7-Zip，并确保终端能运行 `7z`。在项目目录构建服务端包：

```sh
pnpm install --frozen-lockfile
pnpm pack:server
```

上传 `release/server/overpitted-ubuntu.tar.gz` 和 `overpitted-ubuntu.tar.gz.sha256` 到自己的服务器。在上传目录校验，确认输出 `OK` 后才继续。每次使用全新目录解压，避免旧源码残留；不要解压到程序安装目录 `/opt/overpitted`：

```sh
sha256sum -c overpitted-ubuntu.tar.gz.sha256
deployment_dir="$(mktemp -d "$PWD/overpitted-deploy-XXXXXX")"
tar -xzf overpitted-ubuntu.tar.gz -C "$deployment_dir"
sudo bash "$deployment_dir/overpitted/server/deploy/install.sh"
```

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

用户产物默认在项目上级目录：`OverPitted-版本-Windows-x64-portable.zip`、同名 `.sha256.txt` 及对应解压目录。分发 ZIP 和校验文件；玩家完整解压后运行 `OverPitted/OverPitted.exe`，保留同目录全部运行时文件。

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

把备份另存一份到服务器之外。然后上传新包、校验 SHA256，并按前面的 `mktemp` 步骤解压到全新目录，执行不带域名和邮箱参数的安装命令。安装会短暂重启服务；程序文件更新，持久化数据保留。同一数据目录只运行一个服务进程。

已有 HTTPS 时，保留现有 Nginx 与证书配置，只将站点代理 `location /` 中的 `client_max_body_size` 调整为 `3m`，以容纳小于 1 MB 图片的 Base64 JSON 上传。执行 `sudo nginx -t && sudo systemctl reload nginx` 验证并重载；普通升级不要重复传域名运行证书配置步骤。没有 Nginx、仅用 SSH 隧道测试时无需此项。

运行数据、密钥和备份不要上传 GitHub。更多功能和环境变量见 [多人服务说明](multiplayer.md)、[玩家资产与图片](server-assets.md) 与 [服务端说明](../server/README.md)；玩家操作见 [使用指南](USER_GUIDE.md)。
