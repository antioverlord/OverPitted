# 抽卡音效

这里的 8 段录音来自 [Kenney Casino Audio 1.1](https://kenney.nl/assets/casino-audio)，原作者 Kenney，以 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) 发布。

本项目使用 [LEN5010/AsoulTappo](https://github.com/LEN5010/AsoulTappo) 已调整响度并转为 AAC 的版本，直接保留文件字节。来源固定到提交 `4dd558784b7e1aae537691ebb50b23e293eac3d7` 的 `client/src/assets/sfx/`；该目录的 [LICENSE.md](https://github.com/LEN5010/AsoulTappo/blob/4dd558784b7e1aae537691ebb50b23e293eac3d7/client/src/assets/sfx/LICENSE.md) 明确这些卡牌录音按 CC0 使用。

| 本地文件 | Kenney 原文件 | 作用 |
| --- | --- | --- |
| pack-open.m4a | cards-pack-open-1.ogg | 开包、幕布进入 |
| flip-1.m4a ~ flip-4.m4a | card-place-1.ogg ~ card-place-4.ogg | 翻牌时随机选择一次录音 |
| slide-1.m4a ~ slide-3.m4a | card-slide-1.ogg ~ card-slide-3.ogg | 卡片移入放大展示 |

仅复制上述 CC0 录音。AsoulTappo 的《Quiet》音乐、番茄钟提示音、人物语音与美术不在本目录中。`src/ui/gacha-sound.ts` 独立实现播放、静音、缓存与生命周期处理；参考开包/翻牌的触发时机与轻重变化。播放跟随应用现有「翻页音效」开关，原有进站扳手翻页录音保持原样。
