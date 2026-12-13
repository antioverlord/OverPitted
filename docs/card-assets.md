# 卡图独立资源包

代码、卡池数据与约 2.05 GB 的图片分开更新。原始图片保留在本机 public/cards，画质和 URL 不变。Git 与默认源码归档排除该目录下的 WebP、PNG、JPEG、GIF、AVIF 图片，保留来源说明和 public/card-assets-manifest.json。清单逐文件记录路径、大小与 SHA256，可提交 Git。

## 日常代码更新

运行 pnpm pack:server，生成 release/server/overpitted-ubuntu.tar.gz 和同名 .sha256。服务器专用构建写入 dist-server/，不覆盖本机开发和 Electron 使用的 dist/，也不复制卡图；代码包仍携带完整卡图清单。已有服务器升级时，安装程序会把旧 /opt/overpitted/dist/cards 自动迁移到 /var/lib/overpitted/cards，再检查新清单的每一张图片。仅代码变化时无需再传图片。

安装失败提示 Missing card asset 或 SHA256 mismatch 时，先上传匹配的完整或增量卡图包，并与代码包解压到同一个全新目录，再运行安装脚本。校验在停止服务前执行；缺图不会被当作成功安装。目录里的旧卡图不会被删除，历史收藏仍可读取。

## 首次打包与部署

有完整本地卡图库时运行：

~~~sh
pnpm pack:cards
pnpm pack:server
~~~

完整卡图包位于 release/cards/overpitted-cards-<清单 revision 前12位>.tar.gz，另外生成同名 .sha256 和 .manifest.json。文件名由内容决定；重复打包相同内容不会覆盖已有包，可用 --output-dir 指定新目录。保存 .manifest.json 作为以后生成增量包的基准。

上传代码包和卡图包（以及两者的 .sha256），在服务器上传目录执行；将 card_archive 改成实际文件名：

~~~sh
sha256sum -c overpitted-ubuntu.tar.gz.sha256
card_archive=overpitted-cards-xxxxxxxxxxxx.tar.gz
sha256sum -c "$card_archive.sha256"
deployment_dir="$(mktemp -d "$PWD/overpitted-deploy-XXXXXX")"
tar -xzf overpitted-ubuntu.tar.gz -C "$deployment_dir"
tar -xzf "$card_archive" -C "$deployment_dir"
sudo bash "$deployment_dir/overpitted/server/deploy/install.sh"
~~~

两条校验都显示 OK 后才解压。安装器把 overpitted/card-assets/cards 合并到持久化目录，保存 /var/lib/overpitted/cards-manifest.json。资源包属于静态公开资源，不含玩家数据、密钥或配置。备份玩家数据时，cards/ 可单独备份；必须保留 game.json、media/、密钥等其余持久化数据。

## 后续只上传变化的卡图

新增或更换图片后，使用服务器当前已安装版本对应的完整清单：

~~~sh
pnpm pack:cards --baseline path/to/previous.tar.gz.manifest.json
pnpm pack:server
~~~

增量包只包含新文件或 SHA256 改变的文件，同时附带新版完整清单。没有变化时提示无需上传，不生成空包。也可从服务器取回 cards-manifest.json 作为基准。必须从服务器实际已有版本生成增量；缺少前置图片时安装会拒绝，不能把增量当作新服务器的完整包。

新增卡图时先 pack:cards，再 pack:server，确保代码包携带新清单。更新代码包和增量包按首次部署方式解压到同一新目录，然后安装。删除目录里的图片不会从服务器移除旧图片，以免历史卡片失效。

## 获取源码后恢复本地图片

Git 和默认源码归档不再自带卡图。下载匹配的完整卡图包、校验并解压后，在项目中执行：

~~~sh
pnpm assets:restore path/to/overpitted/card-assets
pnpm assets:verify
pnpm dev
~~~

恢复工具会先验证图片，再复制到 public/cards；应用增量时也会检查未变化的本地图片是否齐全。恢复后 assets:verify 应通过源码所附清单校验。pnpm build 和 build:desktop 要求图片完整，因此不会悄悄产出缺图的桌面包。仅构建服务器代码包可直接使用 pnpm build:server，无需本地卡图。

pnpm assets:manifest 用于在完成图片与卡池修改后重新生成清单。pnpm pack:cards 会自动完成此步骤。普通代码修改无需刷新清单。

## 需要完整归档时

- pnpm pack:source 默认生成不含卡图的源码 ZIP；追加 --include-card-assets 可恢复完整源码归档。
- pnpm pack:server 默认不含卡图；追加 --include-card-assets 会从本地完整卡图库复制图片到部署包。
- `pnpm build:desktop` 和 `pnpm pack:win` 需要 Python 3 和支持 WebP 的 Pillow。Windows 可运行 `py -m pip install Pillow`，也可设置 `PYTHON` 指向已安装 Pillow 的解释器。玩家无需安装这些工具。
- 桌面构建保留全部卡面。仅对至少 140,000 字节的静态 Topps WebP 尝试有损压缩，长边上限 1200 像素，质量 84。保持宽高比，不放大，不裁切，结果未缩小时保留原文件。缓存存放在 `.cache/desktop-cards/`，按原图摘要和编码参数复用。
- `dist-desktop/card-assets-manifest.json` 只描述桌面副本。运行 `node scripts/card-assets.mjs verify --cards-dir dist-desktop/cards --manifest dist-desktop/card-assets-manifest.json` 校验。服务器和源码恢复继续使用 `public/card-assets-manifest.json` 及原图。

大归档继续支持原有分卷和 SHA256 校验。分卷只改变传输方式，不降低实际总体积。
