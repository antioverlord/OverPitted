const { app } = require('electron');
const { mkdirSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const [archive, output, profile] = process.argv.slice(2);
const began = Number(process.env.OVP_BENCH_STARTED);
const report={archive,processStart:began,errors:[],resources:[]};
app.setPath('userData',resolve(profile));
const elapsed=()=>Date.now()-began;
const watchdog=setTimeout(()=>finish(1,'Startup timed out'),30000);
function finish(code,error){clearTimeout(watchdog);mkdirSync(resolve(output,'..'),{recursive:true});writeFileSync(output,JSON.stringify({...report,passed:code===0,error},null,2));app.exit(code);}
app.whenReady().then(()=>report.electronReadyMs=elapsed());
app.on('browser-window-created',(_event,win)=>{
  report.windowCreatedMs=elapsed();
  win.webContents.session.webRequest.onBeforeRequest((details,callback)=>{
    if (/\.js(?:\?|$)/.test(details.url)) report.resources.push(details.url);
    callback({});
  });
  win.show=()=>win.showInactive();
  win.once('show',()=>report.windowShownMs=elapsed());
  win.webContents.setAudioMuted(true);
  win.webContents.on('render-process-gone',(_event,details)=>report.errors.push(details));
  win.webContents.on('console-message',(_event,details)=>{if(/Uncaught|Unhandled.*Error|Unhandled Promise Rejection/i.test(details.message))report.errors.push(details.message)});
  win.webContents.once('did-finish-load',async()=>{
    report.documentLoadedMs=elapsed();
    try{
      for(let n=0;n<1200;n++){
        const ready=await win.webContents.executeJavaScript("!!document.querySelector('.news-page') && !document.querySelector('.main')?.inert && !document.querySelector('.side')?.inert && getComputedStyle(document.querySelector('.shutter')).visibility==='hidden'");
        if(ready){report.interactiveMs=elapsed();report.afterShowMs=report.interactiveMs-report.windowShownMs;if(report.errors.length)throw Error(JSON.stringify(report.errors));return finish(0);}
        await new Promise(r=>setTimeout(r,20));
      }
      throw Error('App never became interactive');
    }catch(e){finish(1,String(e.stack||e));}
  });
});
require(join(resolve(archive),'main.cjs'));
