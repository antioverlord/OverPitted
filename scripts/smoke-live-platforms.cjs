// Exercise public room/status and SSE through the packaged ovp:// protocol.
const { app } = require('electron');
const { resolve, join } = require('node:path');
const { mkdirSync, writeFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const index = process.argv.indexOf('--target');
if (index < 0) throw new Error('--target must identify a built preview');
const target = resolve(process.argv[index + 1]);
const output = resolve('.cache/live-platforms-smoke');
mkdirSync(output, { recursive: true });
app.setPath('userData', join(output, 'profile'));
const report = { target, rooms: [], subscriptions: [], rendererErrors: [] };
const watchdog = setTimeout(() => finish(1, 'Packaged live API check timed out'), 80000);
let finished = false;
function finish(code, error) {
  if (finished) return; finished = true; clearTimeout(watchdog);
  writeFileSync(join(output, 'result.json'), JSON.stringify({ ...report, passed: code === 0, error }, null, 2));
  app.exit(code);
}
app.on('browser-window-created', (_event, win) => {
  // No human interaction, user profile or visible test windows.
  win.on('show', () => win.hide());
  win.webContents.on('console-message', details => { if (details.level === 'error') report.rendererErrors.push(details.message); });
  win.webContents.once('did-finish-load', async () => {
    try {
      const result = await win.webContents.executeJavaScript(`(async () => {
        const rooms = ['https://live.bilibili.com/23954427', 'https://www.qie.tv/10193696'];
        const statuses = await Promise.all(rooms.map(async room => {
          const response = await fetch('/f1/room?url=' + encodeURIComponent(room), {signal:AbortSignal.timeout(20000)});
          const data = await response.json();
          return {status:response.status,platform:data.platform,live:data.live,title:typeof data.title==='string',checkedAt:data.checkedAt};
        }));
        const subscriptions = await Promise.all(rooms.map(async room => {
          const controller = new AbortController(); const timeout = setTimeout(()=>controller.abort(),35000);
          const states=[]; let reader;
          try {
            const response = await fetch('/f1/danmaku?url='+encodeURIComponent(room),{signal:controller.signal});
            reader=response.body.getReader(); let buffer=''; const decoder=new TextDecoder();
            while (true) {
              const {value,done}=await reader.read(); if(done)break; buffer+=decoder.decode(value,{stream:true});
              let end;
              while((end=buffer.indexOf('\\n\\n'))>=0) {
                const frame=buffer.slice(0,end); buffer=buffer.slice(end+2);
                if(!frame.startsWith('data: '))continue; const message=JSON.parse(frame.slice(6));
                if(message.type==='status')states.push(message.state);
                if(message.state==='connected'||message.state==='error'||message.state==='unsupported')return {room,states};
              }
            }
            return {room,states};
          } catch(error) {return {room,states,error:error.name};}
          finally {clearTimeout(timeout);controller.abort();try{await reader?.cancel();}catch{}}
        }));
        return {statuses,subscriptions};
      })()`, true);
      report.rooms = result.statuses; report.subscriptions = result.subscriptions;
      assert.ok(result.statuses.every(room => room.status === 200 && ['live','offline','unknown'].includes(room.live)), 'room status API works over packaged custom protocol');
      assert.ok(result.subscriptions.every(item => item.states.includes('connected')), 'both public platforms authenticate and stream SSE over packaged custom protocol');
      finish(0);
    } catch (error) { finish(1, String(error.stack || error)); }
  });
});
require(join(target, 'resources/app.asar/main.cjs'));
