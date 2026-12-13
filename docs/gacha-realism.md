# 卡片分级与实体出率参考

2026-12-08 起，默认数字池用 **2024 Topps Chrome Formula 1 普通 Hobby** 的公开出率作校准。六档是本应用的分组，不是 Topps 的官方评级，也不代表交易价格。卡池混合多个年份、品牌和盒型，不能把以下数字称为所有实体产品的统一出率。

| 本应用分组 | 默认单抽概率 | 主要依据 |
| --- | ---: | --- |
| 普通 | 75.17% | 基础卡、基础主题子组 |
| 闪卡 | 9.67% | 非编号闪面/平行卡、较高印量平行卡、Finest 的 Uncommon 子组 |
| 稀有 | 11.45% | 普通插卡、印刷签名主题、Finest 的 Rare 子组 |
| 史诗 | 2.27% | 单款编号 /51–/199、明确短印、部分已核实的低出率插卡 |
| 珍藏 | 1.34% | 签名、实物切片、单款编号 /6–/50 |
| 传奇 | 0.10% | 单款编号 /1–/5、SuperFractor、印刷版卡、明确超短印、已核实的极低出率插卡 |

编号优先，签名/实物其次；有编号的高档卡不会因同时含有 Refractor 字样降为闪卡。未证实的稀缺性不会仅凭车手名气、卡片主题中的 “Legend” 或产品价格提高等级。限量门槛和六档命名是应用规则。出率参考产品中，常规插卡的总出现次数可以高于闪卡，因此这里没有强行让每一档的概率递减。

## 可复现的概率来源

- [Topps 官方 2024 Chrome 出率 PDF](https://www.topps.com/media/pdf/odds/2024ToppsChromeFormula1Odds.pdf)，[官方 CDN 副本](https://cdn.shopify.com/s/files/1/0662/9749/5709/files/2024ToppsChromeFormula1Odds.pdf)。仅使用第一列 `5807 - FOR-CHROME 2024 HOBBY DISTRIBUTOR`，共 75 条非空具体卡种记录。Qualifying Lap、Sapphire、Value Box 和 Logofractor 列不参与计算。
- [Topps 官方产品介绍](https://ripped.topps.com/2024-topps-chrome-formula-1-checklist-spotlight-product/)和[普通 Hobby 商品页](https://www.topps.com/products/2024-topps-chrome-formula-1-hobby-box)说明普通 Hobby 每包 **8 张**、每盒 12 包。4 张装属于其他盒型，不能套用这个分母。
- 记录快照为 [gacha-realism-2024-odds.json](gacha-realism-2024-odds.json)，包含来源、PDF SHA-256、产品列、页码和每条原始 `1:N` 数值。PDF 的 SHA-256 为 `5e6b720cf6ac7d93f26eb9d0de747b847a86f77b7e043264cba75d0295707bc3`。

每一具体卡种每包的期望数量按 `1/N` 估算；除以每包 8 张得到单张频率，其百分比为 `100 / (8 × N)`。将各项归入本应用的分组后相加，普通卡取剩余部分。使用最大余数法取整到 0.01%，保证合计 100.00%。官方表本身是四舍五入的出率说明，校准结果也只是近似参考。

运行 `node scripts/gacha-realism.mjs --rates` 可从快照重算。当前未经两位小数取整的百分比依次为 75.1643870340、9.6733807671、11.4488636364、2.2706352789、1.3440230799、0.0987102037。

同档内所有有图片且启用的卡继续等概率抽取。单张卡的应用概率是「所在档概率 ÷ 本档可抽卡数」，没有按每张实体卡的印量再次分配。因此混合数字池不能复原某个实体盒型的逐卡配比，也不模拟每盒固定配卡和连续开盒的关联。内置图鉴已移除缺图条目，仅保留有已验证图片的卡片。

## 分类证据与保守处理

`scripts/gacha-realism.mjs` 导出 `classifyCard(metadata)`，返回 `{ rarity, rule, reason }`。`reason` 是可在卡片详情展示的中文说明，`rule` 是稳定规则标识。批处理命令 `node scripts/gacha-realism.mjs --classify` 从标准输入接收 JSON 数组，按相同顺序输出分类数组。

元数据使用 `setName`、`series`、`subset`、`parallel`、`printRun`、`serial`、`name`、`sourceSlug`。`printRun` 必须表示一款卡的明确发行上限，不能填产品卡数或销量；Topps NOW 的普通按需印基础卡总印量不据此升级，明确的 `/N` 序列或平行卡信息才按限量处理。NOW 的 Black/Gold Foil 等 slug 只说明版本，不能套用 Chrome 的同色编号。

颜色到编号的推断仅限官方已核实的 **2024 Chrome 普通产品**，不跨年份套用，也不套用 Sapphire/Logofractor。例如 Aqua Sonar /150，Gold /50，Orange /25，Black /10，Red /5；Purple/Green、Gold/Purple、Orange/Red、Red/Green 是非编号双色版本。[Topps 官方介绍](https://ripped.topps.com/2024-topps-chrome-formula-1-checklist-spotlight-product/)亦明确 F1 Armour 为 /50，并将 **Circuit Masters Signatures 列入亲笔签名卡**。它不能与 Turbo Attax 的 Signature Style 印刷签名混为一类。标注 facsimile、printed signature 或 Signature Style 的条目不按亲笔签名升级；manufactured relic 不按比赛使用的实物升级。

已核实的 2024 Chrome Hobby 特殊插卡包括 Inside Trax 1:432、Futuro 1:289、Turn Up the Lights 1:289、Ultrasonic 1:720，以及 The Grid 1:1442；前四项归史诗，最后一项归传奇。这些门槛仍是本应用分组，不能推断相同名称在其他年份具有相同出率。

另有 2025 普通 Chrome 的 Image Variations，按[Topps 原始出率表镜像](https://xcdn.checklistinsider.com/public/2025/11/2025-Topps-Chrome-Formula-1-Racing-Checklist-Downloads-odds.pdf)第 5 页 Hobby 栏 1:2881 归传奇，不延伸至其他年份或 Sapphire / Logofractor。原有 28 个独立版本的编号证据保存在 [legacy-card-editions.json](legacy-card-editions.json)：23 张可直接读取图片样本号，其余限量依据同年同产品的明确版本定义；两张非编号变图版没有虚构印量。该补充不改变默认 2024 Hobby 概率校准。

为避免把基础卡主题误当插卡，分类还识别以下基础子组；其他命名子组在没有更强证据时按常规插卡分组，**不声称有官方短印概率**：

- Chrome/Sapphire 的车手、车辆、比赛获胜者、Pole Position、负责人、双人卡、标志卡等基础主题，见 [2025 Chrome 清单](https://checklists.cards/checklists/2025-topps-chrome-formula-1/)。
- Paddock Pass 的 F1 Closeups，见 [Topps 官方 2024 清单](https://www.topps.com/media/pdf/FOR2409-2024ToppsPaddockPassFormula1-Checklist.pdf)。
- Composite 的八种基础设计，见 [2026 产品清单与官方文档链接](https://thecardboardreporthq.com/articles/2026-topps-composite-formula-1-checklist-box-guide)。
- Eccellenza、La Passione、La Squadra、Supremo、Trionfo、Veterano 基础主题，见 [2024 产品清单](https://www.checklistinsider.com/2024-topps-eccellenza-formula-1/amp)。
- McLaren Racing 2025 的标准主题，见 [基础卡、签名和实物分组清单](https://degreegrading.com/checklists/2025-topps-mclaren-racing/)。
- Turbo Attax 的基础赛事/车队主题及明确的 2024 镜面、彩虹闪面子组，见 [2024 清单说明](https://gridcards.co.uk/blogs/collections/f1-turbo-attax-2024-checklist)。

2024 Finest 的 Finest Formulas 虽然名称不含 Relic，仍按实物卡处理；Signature Fashion 属于签名卡，见 [2024 Finest 卡种清单](https://www.halloflists.com/products/2024-topps-finest-formula-1)。仅在卡片自身 URL 明确包含 Refractor、Checker Flag、SuperFractor 等材质标识时补充遗漏的平行信息，不从 URL 的颜色推断未知年份的限量。

## 存档和在线设置

本机与在线抽卡均按每张固定概率独立抽取，不设累计保底。实体产品的单包/整盒配卡规则不能等同于数字抽卡累计 200/400 抽必得。当前一包 10 张售价 300 Pitcoins，一盒 10 包共 100 张售价 3000 Pitcoins；重复返还金额保持原规则。

新默认用于本机离线抽卡，以及数据库尚无 `gachaConfig` 的服务器。已保存的在线概率和配置版本保留；旧配置中的保底阈值不再生效，旧计数不再累计。管理员可在「抽卡规则」将六档概率改为本页值并保存。

所有旧卡 ID 保留；已有历史消费和退款不重新计算。旧 v1 存档升级需要的 212 张原卡退款值保存在 `src/data/gacha-legacy-refunds.json`，避免重分级影响历史权益。新抽卡记录保存当次实际 `gachaConfig`，并以 `fixed-v2` 标识每张 30 Pitcoins 的新价格；旧 `resonance-v1`、`fixed-v1` 记录仍按每张 160 Pitcoins 读取。这些标识区分价格/返还规则，概率以记录中的配置为准。

验证命令：`node --test scripts/gacha-realism.test.mjs scripts/gacha.test.mjs scripts/gacha-config.test.mjs`。服务端规则修改后先运行 `node scripts/sync-server-game.mjs`，使离线端与服务端共享同一份计算逻辑。
