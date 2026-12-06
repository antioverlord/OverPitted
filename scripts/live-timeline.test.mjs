import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { installMiniPlayer } from '../electron/mini-player.mjs';

const compiled = await build({ entryPoints: ['src/lib/live-danmaku-timeline.ts'], bundle: true, write: false, format: 'esm', platform: 'node' });
const { DanmakuTimeline } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const comment = (id, timestamp, extra = {}) => ({ id, timestamp, text: `comment ${id}`, user: 'guest', color: '#ff0000', ...extra });

test('comments follow delayed playback and stay queued while paused', () => {
  const line = new DanmakuTimeline();
  line.advance(10000); line.push(comment('first', 12000), 12000);
  assert.deepEqual(line.advance(11999), []);
  assert.deepEqual(line.advance(12500, true), []);
  assert.equal(line.advance(12500)[0].id, 'first');
  assert.deepEqual(line.advance(13000), []);
});
test('reconnect duplicates, excessive history, and unsafe colors are bounded', () => {
  const line = new DanmakuTimeline();
  line.advance(199999);
  line.push(comment('one', 200000, { color: 'url(https://evil.invalid)', text: 'x'.repeat(250) }), 200000);
  line.push(comment('one', 200000), 200000);
  line.push(comment('old', 100), 200000);
  line.push(comment('future', 250000), 200000);
  const due = line.advance(200001);
  assert.equal(due.length, 1); assert.equal(due[0].text.length, 180); assert.equal(due[0].color, '#ffffff');
});
test('forward seeks skip expired comments and backwards seek establishes a new cursor', () => {
  const line = new DanmakuTimeline(); line.advance(10000);
  for (let i = 1; i <= 30; i++) line.push(comment(String(i), 10000 + i * 1000), 40000);
  assert.equal(line.advance(40000).length, 8);
  assert.deepEqual(line.advance(15000).map(m => m.id), ['5']);
  assert.deepEqual(line.advance(16000).map(m => m.id), ['6']);
  line.clear(); assert.deepEqual(line.advance(40000), []);
});
test('desktop mini window restores bounds, minimum size, maximized and pin state; rejects other senders', () => {
  let handler, nav; let bounds = {x:20,y:30,width:1280,height:860}, minimum=[1024,700], max=true, pinned=false;
  const original = {...bounds};
  const win = {
    webContents: { on: (_name, callback) => { nav=callback; } },
    getNormalBounds:()=>({...bounds}), getBounds:()=>({...bounds}), isMaximized:()=>max,
    getMinimumSize:()=>minimum.slice(), isAlwaysOnTop:()=>pinned,
    unmaximize:()=>{max=false;}, maximize:()=>{max=true;},
    setMinimumSize:(...value)=>{minimum=value;}, setBounds:value=>{bounds=value;}, setAlwaysOnTop:value=>{pinned=value;}, once:()=>{},
  };
  installMiniPlayer(win, { ipcMain:{handle:(_name,callback)=>{handler=callback;}}, screen:{getDisplayMatching:()=>({workArea:{x:0,y:0,width:1920,height:1080}})} });
  assert.equal(handler({sender:{}},true),false);
  assert.equal(handler({sender:win.webContents},true),true); assert.equal(pinned,true); assert.equal(max,false); assert.equal(bounds.width,720);
  assert.equal(handler({sender:win.webContents},true),true);
  assert.equal(handler({sender:win.webContents},false),false); assert.deepEqual(bounds,original); assert.deepEqual(minimum,[1024,700]); assert.equal(max,true); assert.equal(pinned,false);
  handler({sender:win.webContents},true); nav({},'ovp://app/',false,true);
  assert.deepEqual(bounds,original); assert.equal(pinned,false);
});
