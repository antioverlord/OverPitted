import test from 'node:test';
import assert from 'node:assert/strict';
import { platformRoom } from '../src/lib/live-platforms.js';

test('room URLs preserve match IDs and distinguish direct streams from platform pages', () => {
  for (const [id, address] of Object.entries({
    tencent: 'sports.qq.com/kbsweb/game.htm?mid=100000:12345', huya: 'www.huya.com/123',
    douyu: 'www.douyu.com/456', kuaishou: 'live.kuaishou.com/u/abc', douyin: 'live.douyin.com/789',
  })) {
    const room = platformRoom(`http://${address}`);
    assert.equal(room.id, id);
    assert.equal(room.url, `https://${address}`);
    assert.equal(room.chat, room.url);
  }
  assert.equal(platformRoom('1234').url, 'https://live.bilibili.com/1234');
  assert.equal(platformRoom('https://m.qie.tv/123?from=app').native, false);
  for (const url of ['https://www.huya.com/a.m3u8', 'https://kick.com.example.org/a', 'file:///tmp', 'https://user@kick.com/a']) {
    assert.equal(platformRoom(url), null);
  }
});

test('channel links open platform chat for the correct video or channel', () => {
  assert.equal(platformRoom('https://twitch.tv/formula1').chat, 'https://www.twitch.tv/popout/formula1/chat?popout=');
  assert.equal(platformRoom('https://kick.com/f1').chat, 'https://kick.com/popout/f1/chat');
  const video = platformRoom('https://youtu.be/aBCdefG_123?si=share');
  assert.equal(video.chat, 'https://www.youtube.com/live_chat?is_popout=1&v=aBCdefG_123');
  assert.deepEqual(platformRoom('https://www.youtube.com/live/aBCdefG_123'), video);
});
