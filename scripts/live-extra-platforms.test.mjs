import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeDouyu,decodeDouyu } from '../plugins/live-douyu-protocol.mjs';
import { normalizeDanmaku,resolveDanmakuConnection,openDanmaku } from '../plugins/live-danmaku.mjs';
import { pageJson,parseHuyaRoom,parseDouyuRoom,parseKickRoom,huyaAuth,douyuAuth,resolveDouyu } from '../plugins/live-other-rooms.mjs';
import { identifyLiveRoom } from '../plugins/live-rooms.mjs';
import { platformRoom } from '../src/lib/live-platforms.js';
import { EventEmitter } from 'node:events';
import { installPlatformChat } from '../electron/platform-chat.mjs';

test('Douyu framing handles UTF-8, escaped delimiters, concatenation and partial frames',()=>{
 const frame=encodeDouyu({type:'chatmsg',txt:'进站/@A 加油',nn:'车迷'},690);
 const result=decodeDouyu(Buffer.concat([frame,frame,frame.subarray(0,16)]));
 assert.equal(result.messages.length,2); assert.equal(result.messages[0].txt,'进站/@A 加油');
 assert.equal(result.rest.length,16);
 const complete=decodeDouyu(Buffer.concat([result.rest,frame.subarray(16)]));
 assert.equal(complete.messages.length,1);
 for(const offset of [0,4,8,10,frame.length-1]){const bad=Buffer.from(frame);bad[offset]^=255;assert.throws(()=>decodeDouyu(bad));}
 assert.throws(()=>decodeDouyu(Buffer.alloc(3*1024*1024)));
 const chat=normalizeDanmaku('douyu',{body:Buffer.from(JSON.stringify({...result.messages[0],cid:'abc',col:'3'}))},1700000000000);
 assert.equal(chat.text,'进站/@A 加油');assert.equal(chat.color,'#7ac84b');assert.equal(chat.id,'douyu:abc');
 assert.equal(normalizeDanmaku('douyu',{body:Buffer.from('{"type":"dgb","txt":"gift"}')}),null);
});

test('platform identities and embedded chat preserve room and video identity',()=>{
 for(const id of ['huya','douyu']){
  assert.equal(identifyLiveRoom(`https://m.${id}.com/123?from=app`).url,`https://www.${id}.com/123`);
  assert.equal(platformRoom(`https://www.${id}.com/123`).embeddedChat,true);
 }
 assert.equal(platformRoom('https://youtu.be/jfKfPfyJRdk').embeddedChat,true);
 assert.equal(platformRoom('https://www.youtube.com/').embeddedChat,false);
 assert.equal(platformRoom('https://twitch.tv/directory').embeddedChat,false);
 assert.equal(platformRoom('https://www.douyu.com.evil.com/123'),null);
});

test('room metadata reads literal JSON without evaluating page code and preserves unknown status',()=>{
 assert.deepEqual(pageJson('x={"title":"}\\\"","a":[1,2]};evil()',/x=/),{title:'}"',a:[1,2]});
 assert.equal(pageJson('x=(()=>{throw Error()})()',/x=/),null);
 assert.equal(pageJson('x={bad}',/x=/),null);
 assert.equal(parseHuyaRoom('TT_ROOM_DATA = {"state":"OFF","profileRoom":123};').live,'offline');
 assert.equal(parseHuyaRoom('<html>error</html>').live,'unknown');
 assert.equal(parseDouyuRoom({error:0,data:{room_id:123,room_status:'2'}}).live,'offline');
 assert.equal(parseDouyuRoom({error:1,data:{room_id:123,room_status:'1'}}),null);
 assert.equal(parseKickRoom({id:1,slug:'channel',livestream:null,playback_url:'https://cdn.example/stale.m3u8'}).live,'offline');
 assert.equal(parseKickRoom({id:1,slug:'channel',livestream:{id:2}}).live,'live');
 assert.equal(parseKickRoom({id:1,slug:'channel'}).live,'unknown');
 assert.equal(parseKickRoom({slug:'channel'}),null);
});

test('media authorization binds stream, room, timestamp and bounded provider seed',async()=>{
 const seed={rand_str:'seed',key:'key',enc_time:2,is_special:0};
 assert.notEqual(douyuAuth('1',123,seed),douyuAuth('2',123,seed));
 assert.notEqual(douyuAuth('1',123,seed),douyuAuth('1',124,seed));
 assert.throws(()=>douyuAuth('1',123,{...seed,enc_time:10001}));
 const token=new URLSearchParams({fm:Buffer.from('prefix_$0_$1_$2_$3').toString('base64'),wsTime:'ffffffff',ctype:'huya_live'}).toString();
 const a=new URLSearchParams(huyaAuth('stream',token,1700000000000,12345678));
 assert.match(a.get('wsSecret'),/^[a-f\d]{32}$/);assert.equal(a.get('u'),'3160493568');
 assert.notEqual(a.get('wsSecret'),new URLSearchParams(huyaAuth('other',token,1700000000000,12345678)).get('wsSecret'));
 assert.equal(huyaAuth('stream','fm=invalid&wsTime=0'), '');
 const calls=[];
 const result=await resolveDouyu({url:'https://www.douyu.com/123',roomId:'123'},'0',{fetchImpl:async(url,init)=>{
  calls.push({url,init});return {ok:true,json:async()=>url.includes('getEncryption')?{error:0,data:{...seed,enc_data:'seed'}}:{error:0,data:{rtmp_url:'https://cdn.example/live',rtmp_live:'stream.flv?token=x',rate:4,multirates:[{rate:4,name:'高清'}]}}};
 }});
 assert.equal(calls[1].init.method,'POST');assert.equal(result.url,undefined);assert.match(result.error,/未开放/);
});

test('Douyu guest connection authenticates before joining and forwards chats only',async()=>{
 const events=[],sockets=[];
 class Socket{
  readyState=1; constructor(url){this.url=url;sockets.push(this);queueMicrotask(()=>this.onopen?.());}
  send(frame){const fake=Buffer.from(frame);fake.writeUInt16LE(690,8);const msg=decodeDouyu(fake).messages[0];this.sent??=[];this.sent.push(msg);}
  close(){this.closed=true;}
 }
 const controller=new AbortController();
 const fetchImpl=async()=>({ok:true,text:async()=>'{"error":0,"data":{"room_id":999}}'});
 const info=await resolveDanmakuConnection('https://www.douyu.com/123',{fetchImpl});
 assert.equal(info.auth.roomid,'999');assert.equal(new URL(info.endpoint).hostname,'danmuproxy.douyu.com');
 openDanmaku('https://www.douyu.com/123',{WebSocketImpl:Socket,fetchImpl,signal:controller.signal,onEvent:e=>events.push(e)});
 await new Promise(r=>setTimeout(r,0));const socket=sockets[0];
 assert.equal(socket.sent[0].type,'loginreq');assert.equal(socket.sent.some(s=>s.type==='joingroup'),false);
 socket.onmessage({data:encodeDouyu({type:'loginres'},690)});
 assert.equal(socket.sent[1].type,'joingroup');
 socket.onmessage({data:encodeDouyu({type:'chatmsg',txt:'加油',cid:'message'},690)});
 assert.equal(events.filter(e=>e.type==='message').length,1);
 controller.abort();assert.equal(socket.closed,true);
});

test('embedded chats isolate provider cookies, guard application IPC and keep login inside the app',async()=>{
 const ipcMain=new EventEmitter();const handlers=new Map();ipcMain.handle=(name,fn)=>handlers.set(name,fn);ipcMain.removeHandler=name=>handlers.delete(name);
 const windows=[];
 class Contents extends EventEmitter{
  mainFrame={url:'ovp://app/'}; url=''; destroyed=false;
  setAudioMuted(){} setWindowOpenHandler(fn){this.popup=fn;} isDestroyed(){return this.destroyed;}
  async loadURL(url){this.url=url;this.emit('dom-ready');}getURL(){return this.url;}
  async executeJavaScript(){return true;}async insertCSS(){}reload(){this.emit('dom-ready');}
  send(){}close(){this.destroyed=true;}
 }
 class View{webContents=new Contents();constructor(options){this.options=options;}setBounds(rect){this.rect=rect;}setVisible(value){this.visible=value;}}
 class Login extends EventEmitter{webContents=new Contents();constructor(options){super();this.options=options;windows.push(this);}isDestroyed(){return false;}focus(){}loadURL(url){return this.webContents.loadURL(url);}destroy(){this.emit('closed');}}
 const win=new EventEmitter();win.webContents=new Contents();win.isDestroyed=()=>false;win.getContentSize=()=>[1280,860];win.webContents.getZoomFactor=()=>1;
 const children=[];win.contentView={addChildView:v=>children.push(v),removeChildView:v=>children.splice(children.indexOf(v),1)};
 const partitions=[];
 const session={fromPartition:name=>{partitions.push(name);return {setPermissionRequestHandler(){},setPermissionCheckHandler(){}};}};
 installPlatformChat(win,{BrowserWindow:Login,WebContentsView:View,ipcMain,session});
 const trusted={sender:win.webContents,senderFrame:win.webContents.mainFrame};
 assert.equal(handlers.get('platform-chat:open')({sender:new Contents()},'bad','https://www.douyu.com/123'),false);
 assert.equal(handlers.get('platform-chat:open')(trusted,'bad','https://www.douyu.com.evil.test/123'),false);
 assert.equal(handlers.get('platform-chat:open')(trusted,'a','https://www.douyu.com/123'),true);
 await new Promise(r=>setTimeout(r,0));
 assert.equal(partitions[0],'persist:overpitted-room-douyu');assert.equal(children[0].options.webPreferences.nodeIntegration,false);
 ipcMain.emit('platform-chat:bounds',trusted,'a',{x:900,y:200,width:300,height:500});assert.equal(children[0].visible,true);
 assert.equal(handlers.get('platform-chat:login')(trusted,'a'),true);assert.equal(windows[0].options.modal,true);assert.equal(windows[0].options.parent,win);
 let denied=false;windows[0].webContents.emit('will-navigate',{preventDefault(){denied=true;}},'https://evil.test');assert.equal(denied,true);
 assert.deepEqual(children[0].webContents.popup({url:'https://evil.test'}),{action:'deny'});assert.equal(windows.length,1);
 const old=children[0];handlers.get('platform-chat:open')(trusted,'b','https://www.huya.com/456');
 assert.equal(old.webContents.destroyed,true);assert.equal(children.length,1);
 ipcMain.emit('platform-chat:close',trusted,'a');assert.equal(children.length,1);
 ipcMain.emit('platform-chat:close',trusted,'b');assert.equal(children.length,0);
 win.emit('closed');assert.equal(handlers.size,0);
});
