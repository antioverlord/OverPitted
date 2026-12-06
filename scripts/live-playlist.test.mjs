import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { rewritePlaylist } from '../plugins/f1-stream.mjs';

const compiled = await build({
  entryPoints: ['src/lib/live-playlist.ts'], bundle: true, write: false, format: 'esm', platform: 'node',
});
const { parseChannelPlaylist } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const base = 'https://streams.example/catalog/channels.m3u?token=secret';

test('IPTV metadata preserves names, quoted commas, groups and relative channel URLs', () => {
  const text = '\uFEFF#EXTM3U\r\n#EXTINF:-1 tvg-name="World, Feed" group-title="Sport, Racing",F1 主画面\r\n../live/main.m3u8?token=a%2Bb\r\n#EXTINF:0 tvg-name="Timing, EN",\r\n#EXTGRP:Commentary\r\n//data.example/timing.flv\r\n';
  assert.deepEqual(parseChannelPlaylist(text, base), [
    { name: 'F1 主画面', url: 'https://streams.example/live/main.m3u8?token=a%2Bb', group: 'Sport, Racing' },
    { name: 'Timing, EN', url: 'https://data.example/timing.flv', group: 'Commentary' },
  ]);
});

test('HLS master variants and media segments remain one stream, not channels', () => {
  for (const text of [
    '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=2000\nhigh.m3u8',
    '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\npart1.ts\n#EXTINF:6.0,\npart2.ts',
    '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,NAME="English",URI="audio.m3u8"',
    '#EXTM3U\n#EXTINF:6.0,\npart1.ts\n#EXT-X-ENDLIST',
  ]) assert.equal(parseChannelPlaylist(text, base), null);
});

test('plain M3U supports absolute and relative media URLs without mistaking errors for playlists', () => {
  assert.deepEqual(parseChannelPlaylist('https://a.example/one.m3u8\n../two.flv\nthree.webm', base), [
    { name: 'one.m3u8', url: 'https://a.example/one.m3u8' },
    { name: 'two.flv', url: 'https://streams.example/two.flv' },
    { name: 'three.webm', url: 'https://streams.example/catalog/three.webm' },
  ]);
  for (const text of ['', 'Access denied', '<html>unavailable</html>', '{"error":"offline"}', 'https://a.example/one.m3u8\nnot a URL']) {
    assert.equal(parseChannelPlaylist(text, base), null);
  }
});

test('invalid protocols and malformed URLs are skipped; metadata never leaks across skipped entries', () => {
  assert.deepEqual(parseChannelPlaylist('#EXTM3U\n#EXTINF:-1,Unsafe\njavascript:alert(1)\n#EXTINF:-1,Broken\nhttp://[\n#EXTINF:-1,File\nfile:///etc/passwd\n#EXTINF:-1,RTSP\nrtsp://streams.example/live\n#EXTINF:-1,Markup\n<html>\nhttps://good.example/main.m3u8\n', base), [
    { name: 'main.m3u8', url: 'https://good.example/main.m3u8' },
  ]);
  assert.deepEqual(parseChannelPlaylist('#EXTM3U\n#EXTINF:-1,Empty\n', base), []);
});

test('normalized duplicate URLs retain first channel metadata and names have useful fallbacks', () => {
  assert.deepEqual(parseChannelPlaylist('#EXTM3U\n#EXTINF:-1 group-title="F1",Main\n../live.m3u8\n#EXTINF:-1,Duplicate\nhttps://streams.example/live.m3u8\nhttps://other.example/\n/%E6%95%B0%E6%8D%AE.m3u8\n', base), [
    { name: 'Main', url: 'https://streams.example/live.m3u8', group: 'F1' },
    { name: 'other.example', url: 'https://other.example/' },
    { name: '数据.m3u8', url: 'https://streams.example/%E6%95%B0%E6%8D%AE.m3u8' },
  ]);
});

test('real stream-proxy rewriting, including redirected bases, yields upstream channel URLs once', () => {
  const redirectedBase = 'https://cdn.example/redirected/list/channels.m3u';
  const text = '#EXTM3U\n#EXTINF:-1,Main\n../main.m3u8\n#EXTINF:-1,Data\nhttps://other.example/data.flv?token=1&x=2\n';
  const proxied = rewritePlaylist(text, redirectedBase, 'https://streams.example/');
  assert.deepEqual(parseChannelPlaylist(proxied, base), [
    { name: 'Main', url: 'https://cdn.example/redirected/main.m3u8' },
    { name: 'Data', url: 'https://other.example/data.flv?token=1&x=2' },
  ]);
  assert.deepEqual(parseChannelPlaylist('#EXTM3U\n/f1/hls?url=javascript%3Aalert(1)\n/f1/hls?url=\n', base), []);
});
