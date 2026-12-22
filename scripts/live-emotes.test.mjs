import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBilibiliEmotes } from '../electron/bilibili-login.mjs';
import { normalizeMessageEmotes, platformEmoteImage, splitEmoteText } from '../src/lib/live-emotes.js';

test('Bilibili room emotes retain native text codes, stickers, and unlock state', () => {
  const packages = parseBilibiliEmotes([
    { pkg_name: '房间表情', pkg_type: 3, emoticons: [
      { emoji: '[房间笑]', url: '//i0.hdslb.com/bfs/live/face.png', emoticon_unique: 'room_1', perm: 1 },
      { emoji: '[坏图片]', url: 'https://evil.example/face.png', perm: 1 },
    ] },
    { pkg_name: '大表情', pkg_type: 1, emoticons: [
      { emoji: '[胜利]', url: 'https://i0.hdslb.com/bfs/live/win.webp', emoticon_unique: 'room_88', perm: 0, unlock_need_level: 8 },
    ] },
  ]);
  assert.deepEqual(packages, [
    { name: '房间表情', inline: true, emotes: [{ text: '[房间笑]', url: 'https://i0.hdslb.com/bfs/live/face.png', unique: 'room_1', unlocked: true, level: 0 }] },
    { name: '大表情', inline: false, emotes: [{ text: '[胜利]', url: 'https://i0.hdslb.com/bfs/live/win.webp', unique: 'room_88', unlocked: false, level: 8 }] },
  ]);
});

test('message emotes use platform image hosts and preserve surrounding text', () => {
  assert.equal(platformEmoteImage('javascript:alert(1)'), '');
  assert.deepEqual(normalizeMessageEmotes([{ text: '[笑]', url: 'https://evil.example/a.png' }]), []);
  assert.deepEqual(splitEmoteText('说[笑]啦[笑]', [{ text: '[笑]', url: '//i0.hdslb.com/bfs/live/a.png' }]), [
    { text: '说', url: '' },
    { text: '[笑]', url: 'https://i0.hdslb.com/bfs/live/a.png' },
    { text: '啦', url: '' },
    { text: '[笑]', url: 'https://i0.hdslb.com/bfs/live/a.png' },
  ]);
});
