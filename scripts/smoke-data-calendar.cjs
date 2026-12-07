// Deterministic desktop UI regression. All HTTP is local; result rows below are synthetic fixtures.
// pnpm build:desktop; node scripts/smoke-desktop.mjs scripts/smoke-data-calendar.cjs
// DATA_TEST_DIST can select another built distribution directory.
const { app, BrowserWindow, ipcMain } = require('electron');
const { createServer } = require('node:http');
const { readFileSync, writeFileSync, mkdirSync, existsSync } = require('node:fs');
const { resolve, join, extname, sep } = require('node:path');
const assert = require('node:assert/strict');

const output = resolve('.cache/data-calendar-smoke');
const screenshots = join(output, 'screenshots');
const distribution = resolve(process.env.DATA_TEST_DIST || 'dist-desktop');
mkdirSync(screenshots, { recursive: true });
app.setPath('userData', join(output, 'profile'));
app.commandLine.appendSwitch('force-prefers-reduced-motion', 'reduce');
const snapshot = JSON.parse(readFileSync('src/data/f1.json', 'utf8'));
const catalog = JSON.parse(readFileSync('src/data/season-visuals.json', 'utf8'));
const seasons = new Map(), requests = [], responses = [], checks = [], measurements = [], rendererErrors = [], blockedExternal = [];
const delays = new Map();
const failOnce = new Set();
const fixedDate = '2026-12-06T02:00:00.000Z'; // 10:00 in China: between Abu Dhabi qualifying and the race.
const pause = ms => new Promise(done => setTimeout(done, ms));
const teamLabel = name => ({ 'red bull':'Red Bull Racing', 'racing bulls':'Racing Bulls', 'aston martin':'Aston Martin', haas:'Haas F1 Team' }[name] || name.replace(/\b\w/g, c => c.toUpperCase()));

function fixtureSeason(year) {
  if (seasons.has(year)) return seasons.get(year);
  const cached = resolve(`.cache/season/${year}.json`);
  const base = year === snapshot.season ? snapshot : existsSync(cached)
    ? JSON.parse(readFileSync(cached, 'utf8')).data
    : JSON.parse(readFileSync(`public/schedules/${year}.json`, 'utf8'));
  const data = structuredClone(base);
  data.year = year;
  const visual = catalog[year] || catalog[2024];
  const seen = new Set();
  const roster = Object.values(visual.drivers).filter(driver => {
    if (seen.has(driver.name)) return false;
    seen.add(driver.name); return true;
  });
  // Put Hamilton near the top so historical team changes have a consistent visual target.
  roster.sort((a,b) => Number(b.name === 'Lewis Hamilton') - Number(a.name === 'Lewis Hamilton'));
  data.standings = {
    drivers: roster.map((driver, index) => ({ pos:String(index+1), name:driver.name, team:teamLabel(driver.team), code:driver.name.split(' ').at(-1).slice(0,3).toUpperCase(), nationality:'FIX', points:String(300-index*7) })),
    teams: Object.keys(visual.teams).map((team,index)=>({pos:String(index+1),team:teamLabel(team),points:String(600-index*31)})),
  };
  for (const race of data.races) {
    delete race.resultHeaders;
    const rows = data.standings.drivers.slice(0,8).map((driver,index)=>({pos:String(index+1),no:String(index+1),driver:driver.name,code:driver.code,team:driver.team,teamLogo:'',laps:'58',time:`FIX${year} +${index}s`,points:String(Math.max(0,25-index*3)),q1:'1:20.100',q2:'1:19.200',q3:`1:18.${String(100+index*80).padStart(3,'0')}`,img:'',color:'',cells:[]}));
    race.results = {race:rows,qualifying:structuredClone(rows),sprint:[],sprintQualifying:[],practice:[]};
    if (race.slug === 'australia' || race.slug === 'china') {
      race.results.practice1 = rows.map(row => ({ ...row, time:'1:21.500', laps:'24', points:'' }));
      if (race.slug === 'australia') {
        race.resultsIncomplete = year === 2026;
        race.results.practice2 = rows.map(row => ({ ...row, time:'1:20.500', laps:'28', points:'' }));
        race.results.practice3 = rows.map(row => ({ ...row, time:'1:19.500', laps:'19', points:'' }));
      } else {
        race.results.sprint = structuredClone(rows);
        race.results.sprintStartingGrid = rows.map(row => ({ ...row, time:'1:19.800', points:'' }));
      }
      race.results.startingGrid = rows.map(row => ({ ...row, time:'1:18.500', points:'' }));
      race.results.fastestLaps = Array.from({length:22},(_,index)=>({ ...rows[index%rows.length], pos:String(index+1), lap:'53', timeOfDay:'16:24:08', time:'1:22.123', avgSpeed:'234.567', points:'' }));
      race.results.pitStops = [1,2].map(stops=>({ ...rows[0], pos:'', stops:String(stops), lap:String(stops*18), timeOfDay:'15:23:45', time:'23.456', total:stops===1?'23.456':'46.912', points:'' }));
    }
  }
  seasons.set(year, data);
  return data;
}
const currentFixture = {...snapshot, ...fixtureSeason(snapshot.season), season:snapshot.season};
const mime = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.svg':'image/svg+xml','.webp':'image/webp','.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.woff2':'font/woff2','.mp3':'audio/mpeg','.wav':'audio/wav'};
let win, server, base, finished = false;
const watchdog = setTimeout(()=>finish(1,'data/calendar smoke timed out'),150000);
const js = code => win.webContents.executeJavaScript(code,true);
async function wait(condition) {
  for (let attempt=0;attempt<120;attempt++) { if(await js(condition)) return; await pause(60); }
  throw Error('UI condition timed out: '+condition);
}
async function click(selector) {
  await js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el||el.disabled)throw Error('Missing enabled control '+${JSON.stringify(selector)});el.scrollIntoView({block:'nearest'});el.click();})()`);
}
async function clickText(selector,text) {
  await js(`(()=>{const el=[...document.querySelectorAll(${JSON.stringify(selector)})].find(el=>el.textContent.trim()===${JSON.stringify(text)});if(!el)throw Error('Missing text control '+${JSON.stringify(text)});el.scrollIntoView({block:'nearest'});el.click();})()`);
}
async function nativeKey(key,code=key,virtualKey) {
  const value={key,code,...(virtualKey?{windowsVirtualKeyCode:virtualKey}:{})};
  await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyDown',...value,...(key==='Enter'?{text:'\r',unmodifiedText:'\r'}:{})});
  await win.webContents.debugger.sendCommand('Input.dispatchKeyEvent',{type:'keyUp',...value});
}
async function mouseClick(x,y) {
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',buttons:1,clickCount:1});
  await win.webContents.debugger.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',buttons:0,clickCount:1});
}
async function ready(page) {
  await wait(`document.querySelector('.main h1')?.textContent===${JSON.stringify(page==='data'?'数据':'日程')}&&!document.querySelector('.main[inert]')`);
  await wait("document.querySelector('.sync-state')?.textContent.includes('已同步') || document.querySelector('[aria-label=已同步]')");
}
async function navigate(page,year=2026,race='',date=fixedDate,tab='races') {
  console.log('navigate',page,year,race,tab);
  const url=new URL(base); url.search=new URLSearchParams({page,year:String(year),race,tab,testNow:date}).toString();
  await win.loadURL(url.href); await ready(page);
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  assert.equal(await js('Date.now()'),Date.parse(date),'test clock must apply before Vue starts');
  await wait(`document.querySelector('.year-nav b')?.textContent==='${year}'&&!document.querySelector('.head .ui-muted')?.textContent.includes('正在抓取')`);
}
async function yearTo(year) {
  const before=Number(await js("document.querySelector('.year-nav b').textContent"));
  await click(`[aria-label="${year<before?'上一年':'下一年'}"]`);
  await wait(`document.querySelector('.year-nav b')?.textContent==='${year}'&&!document.querySelector('.head .ui-muted')?.textContent.includes('正在抓取')`);
}
async function raceSelected(slug,year,page='data') {
  const expected=fixtureSeason(year).races.find(r=>r.slug===slug);
  if(!expected) {
    await wait(page==='data'?"!!document.querySelector('.selected-race-missing')":"document.querySelector('.detail.ui-empty')?.textContent.includes('本赛季没有所选分站')");
    assert.equal(await js("document.querySelector('.race-head h2')===null"),true,'missing selected race must not silently show a different race');
    return;
  }
  await wait(`document.querySelector('.race-head h2')?.textContent===${JSON.stringify(expected.title)}`);
  if(page==='data') await wait(`document.querySelector('.tbl tbody')?.textContent.includes(${JSON.stringify('FIX'+year)})`);
  assert.equal(await js(`document.querySelector(${JSON.stringify(page==='data'?'.rr.on .rr-main b':'.race.on .rtitle b')})?.textContent`),expected.title.replace(' Grand Prix',''));
}
async function shot(name) {
  await win.webContents.capturePage(undefined,{stayHidden:true}); await pause(80);
  writeFileSync(join(screenshots,name+'.png'),(await win.webContents.capturePage(undefined,{stayHidden:true})).toPNG());
}
async function geometry(label,selector) {
  const actual=await js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)}),r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,clientWidth:el.clientWidth,scrollWidth:el.scrollWidth,viewport:{width:innerWidth,height:innerHeight},rows:[...el.querySelectorAll('tr,li')].slice(0,3).map(e=>({height:e.getBoundingClientRect().height,width:e.getBoundingClientRect().width}))};})()`);
  measurements.push({label,...actual});
  assert.ok(actual.x>=0&&actual.y>=0&&actual.x+actual.width<=actual.viewport.width+1,label+': content remains in viewport');
  return actual;
}

async function preservedSelection() {
  await navigate('data',2026,'australia');
  await raceSelected('australia',2026);
  for(const year of [2025,2024,2025,2026]) {await yearTo(year);await raceSelected('australia',year);}
  assert.equal(requests.filter(r=>r.year===2025).length,1,'returning to cached season must not refetch');
  assert.equal(requests.filter(r=>r.year===2024).length,1);
  await clickText('.rr .rr-main b','Chinese');
  for(const year of [2025,2024,2025,2026]) {await yearTo(year);await raceSelected('china',year);}
  await clickText('.tabs button','积分榜');
  await yearTo(2025);
  assert.equal(await js("document.querySelector('.tabs .on').textContent"),'积分榜','year change must preserve standings tab');
  await clickText('.tabs button','H2H 车手对比');
  await js("(()=>{for(const [label,value] of [['H2H 车手 A','Lando Norris'],['H2H 车手 B','Charles Leclerc']]){const el=document.querySelector('[aria-label=\"'+label+'\"]');el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));}})()");
  // Start from a fresh page so 2024 is genuinely uncached, preserving a nondefault pair.
  await navigate('data',2025,'',fixedDate,'h2h');
  await js("(()=>{for(const [label,value] of [['H2H 车手 A','Lando Norris'],['H2H 车手 B','Charles Leclerc']]){const el=document.querySelector('[aria-label=\"'+label+'\"]');el.value=value;el.dispatchEvent(new Event('change',{bubbles:true}));}})()");
  delays.set(2024,450);
  await yearTo(2024);
  assert.equal(await js("document.querySelector('.tabs .on').textContent"),'H2H 车手对比','year change must preserve H2H tab');
  assert.deepEqual(await js("[...document.querySelectorAll('.h2h select')].map(el=>el.value)"),['Lando Norris','Charles Leclerc'],'uncached year must retain existing driver pair');
  await yearTo(2025);
  assert.deepEqual(await js("[...document.querySelectorAll('.h2h select')].map(el=>el.value)"),['Lando Norris','Charles Leclerc'],'cached return must retain existing driver pair');
  delays.delete(2024);await yearTo(2024);
  await clickText('.tabs button','分站成绩');await clickText('.rr .rr-main b','Chinese');await raceSelected('china',2024);
  await click('nav [aria-label="日程"]'); await ready('schedule'); await raceSelected('china',2024,'schedule');
  await yearTo(2023); await raceSelected('china',2023,'schedule');
  await yearTo(2024); await raceSelected('china',2024,'schedule');
  await click('.foot .primary'); await ready('data'); await raceSelected('china',2024);
  checks.push('Australia and non-first China selections survive2026↔2025↔2024 including cached returns; standings/H2H tabs and nondefault Norris/Leclerc pair survive uncached/cached years; schedule/data linkage preserves race');

  await navigate('data',2024,'australia');
  for(const year of [2023,2022,2021,2020]) {await yearTo(year);await raceSelected('australia',year);}
  await shot('missing-australia-2020');
  for(const year of [2021,2022,2023,2024]) {await yearTo(year);await raceSelected('australia',year);}
  await click('nav [aria-label="日程"]'); await ready('schedule');
  for(const year of [2023,2022,2021,2020]) {await yearTo(year);await raceSelected('australia',year,'schedule');}
  for(const year of [2021,2022,2023,2024]) {await yearTo(year);await raceSelected('australia',year,'schedule');}
  checks.push('Australia absent in2020/2021 stays explicitly missing in data and schedule; returning to available years restores Australia rather than another round');

  delays.set(2025,900);delays.set(2024,40);
  await navigate('data',2026,'china');
  const responseStart=responses.length;
  await click('[aria-label="上一年"]'); await click('[aria-label="上一年"]');
  await raceSelected('china',2024);
  await pause(1050);
  assert.equal(await js("document.querySelector('.year-nav b').textContent"),'2024');
  await raceSelected('china',2024);
  assert.deepEqual(responses.slice(responseStart).filter(r=>[2024,2025].includes(r.year)).map(r=>r.year),[2024,2025],'fixture must actually complete older request last');
  delays.clear();
  checks.push('rapid year clicks with actual out-of-order HTTP completion retain latest year and chosen China result');
}

async function calendarOrdering() {
  await navigate('schedule',2026,'',fixedDate);
  await wait("document.querySelector('.head-row').textContent.includes('本站 R23')");
  assert.equal(await js("document.querySelector('.head-row').textContent.includes('下一站 R23')"),false);
  assert.equal(await js("document.querySelectorAll('.session.live').length"),0,'between-session current weekend must not fabricate live session');
  assert.equal(await js("document.querySelector('.races .race .rno').textContent"),'R23');
  await shot('calendar-december-between-sessions');
  const midsummer='2026-07-04T01:00:00.000Z';
  await navigate('schedule',2026,'',midsummer);
  await wait("document.querySelector('.head-row').textContent.includes('本站 R09')");
  assert.equal(await js("[...document.querySelectorAll('.race')].some(el=>el.querySelector('.rno')?.textContent==='R10'&&el.querySelector('.focus-tag')?.textContent.trim()==='下一站')"),true);
  const rounds=await js("[...document.querySelectorAll('.races .rno')].map(el=>Number(el.textContent.slice(1)))");
  assert.deepEqual(rounds,[...Array.from({length:15},(_,i)=>i+9),...Array.from({length:8},(_,i)=>i+1)],'calendar must show current, next, remaining future, then past rounds');
  assert.equal(await js("document.querySelectorAll('.session.live').length"),0);
  await shot('calendar-midsummer-order');
  checks.push('Dec6 between sessions labels AbuDhabi 本站R23; midsummer labels 本站R09 and 下一站R10 and orders current→next→future→past without false live session');
}

async function completeWeekendResults() {
  failOnce.add(2025);
  await navigate('data',2025,'australia');
  await wait("!!document.querySelector('.retry-season')");
  await click('.retry-season');
  await raceSelected('australia',2025);
  assert.equal(await js("!!document.querySelector('.retry-season')"),false,'fallback schedule can recover its results without restarting');
  await navigate('data',2026,'australia');
  await wait("!!document.querySelector('.results-incomplete button')");
  await click('.results-incomplete button');
  await wait("!document.querySelector('.results-incomplete')");
  assert.equal(requests.at(-1).year,2026,'partial current-season results can be retried');
  for (const [label,expected,absent] of [
    ['练习赛 1',['最快圈 / 差距','圈数'],['积分']],
    ['练习赛 2',['最快圈 / 差距','圈数'],['积分']],
    ['练习赛 3',['最快圈 / 差距','圈数'],['积分']],
    ['发车格',['发车位','排位时间'],['圈数','积分']],
    ['最快圈',['所在圈','完成时刻','最快圈时间','平均速度 (km/h)'],['积分']],
    ['进站时间',['进站次数','进站圈','进站时刻','进站用时','累计用时'],['名次','积分']],
  ]) {
    await clickText('.kinds button',label);
    const headers=await js("[...document.querySelectorAll('.tbl th')].map(el=>el.textContent.trim())");
    assert.ok(await js("[...document.querySelectorAll('.tbl tbody tr')].every(el=>el.getBoundingClientRect().height<=56)"),'official-style compact rows');
    for(const text of expected)assert.ok(headers.includes(text),label+': missing '+text);
    for(const text of absent)assert.ok(!headers.includes(text),label+': unexpected '+text);
    if(label==='最快圈') {
      assert.equal(await js("document.querySelectorAll('.tbl tbody tr').length"),22,'keep more than20 fastest laps');
      assert.match(await js("document.querySelector('.tbl tbody tr').textContent"),/16:24:08[\s\S]*1:22.123[\s\S]*234.567/);
      await shot('fastest-laps');
    }
    if(label==='进站时间') {
      assert.equal(await js("document.querySelectorAll('.tbl tbody tr').length"),2);
      assert.deepEqual(await js("[...document.querySelectorAll('.tbl tbody .pos-badge')].map(el=>el.textContent)"),['1','2']);
      assert.equal(await js("document.querySelectorAll('.tbl tbody .gold,.tbl tbody .silver').length"),0);
      await shot('pit-stops');
    }
    assert.equal(await js("document.querySelector('.result-meta a')"),null,'official result link removed');
  }
  await wait("[...document.querySelectorAll('.rr .country-flag')].every(el=>el.complete&&el.naturalWidth>0)");
  assert.equal(await js("document.querySelectorAll('.race-head .country-flag').length"),0);
  assert.equal(await js("document.querySelectorAll('.rr.on .country-flag').length"),1);
  assert.equal(await js("document.querySelectorAll('.rr-main small .country-flag,.race-head h2 .country-flag').length"),0);
  await yearTo(2025);
  await clickText('.kinds button','练习赛 3');
  await clickText('.rr .rr-main b','Chinese');
  const labels=await js("[...document.querySelectorAll('.kinds button')].map(el=>el.textContent.trim())");
  assert.ok(!labels.includes('练习赛 2')&&!labels.includes('练习赛 3'),'sprint weekend does not invent FP2/FP3');
  await clickText('.kinds button','冲刺发车格');
  assert.equal(await js("document.querySelector('.tbl th').textContent"),'发车位');
  await click('nav [aria-label="日程"]');await ready('schedule');
  assert.ok(await js("document.querySelectorAll('.country-flag').length>=2"));
  checks.push('all weekend result kinds render correct columns and compact rows; partial current results retry successfully; all22 fastest laps survive; repeated pit stops have unique rows/no podium medals; no external result link; year switching, sprint FP availability and local flags verified');
}

async function previewImage(imageSelector,year,name,close='escape',keyboard=false) {
  await wait(`(()=>{const i=document.querySelector(${JSON.stringify(imageSelector)});return i?.complete&&i.naturalWidth>0;})()`);
  const before=await js(`(()=>{const img=document.querySelector(${JSON.stringify(imageSelector)}),button=img.closest('button');if(!button)throw Error('Image has no keyboard button');document.querySelectorAll('[data-smoke-preview]').forEach(el=>el.removeAttribute('data-smoke-preview'));button.setAttribute('data-smoke-preview','');button.scrollIntoView({block:'center'});button.focus();return {src:img.getAttribute('src'),alt:img.alt,label:button.getAttribute('aria-label'),width:img.getBoundingClientRect().width,height:img.getBoundingClientRect().height};})()`);
  if(keyboard)await nativeKey('Enter','Enter',13);else await click('[data-smoke-preview]');
  await wait("!!document.querySelector('dialog.image-preview[open]')&&document.querySelector('dialog.image-preview[open] img')?.naturalWidth>0");
  const actual=await js("(()=>{const dialog=document.querySelector('dialog.image-preview[open]'),img=dialog.querySelector('img');return {src:img.getAttribute('src'),alt:img.alt,text:dialog.textContent,width:img.getBoundingClientRect().width,height:img.getBoundingClientRect().height,focusInside:dialog.contains(document.activeElement)};})()");
  assert.equal(actual.src,before.src,'preview must use the clicked season asset');
  assert.match(actual.src,new RegExp('/'+year+'/'));
  assert.ok((actual.alt+' '+actual.text).includes(name),'preview identifies correct driver/team');
  assert.ok((actual.alt+' '+actual.text).includes(String(year)),'preview identifies season');
  assert.ok(actual.width>before.width||actual.height>before.height,'preview is genuinely larger than thumbnail');
  assert.equal(actual.focusInside,true,'dialog receives focus');
  await nativeKey('Tab','Tab',9);
  assert.equal(await js("document.querySelector('dialog.image-preview[open]').contains(document.activeElement)"),true,'Tab stays inside modal');
  measurements.push({label:'preview '+year+' '+name,thumbnail:before,preview:actual});
  await shot('preview-'+year+'-'+name.toLowerCase().replace(/[^a-z0-9]+/g,'-'));
  if(close==='button')await click('dialog.image-preview[open] [aria-label="关闭图片预览"]');
  else if(close==='backdrop')await mouseClick(4,4);
  else await nativeKey('Escape','Escape',27);
  await wait("!document.querySelector('dialog.image-preview[open]')");
  assert.equal(await js("document.activeElement===document.querySelector('[data-smoke-preview]')"),true,'closing preview restores keyboard focus');
}

async function imagePreviews() {
  for(const year of [2026,2025,2024]) {
    await navigate('data',year,'',fixedDate,'standings');
    await wait("document.querySelectorAll('.board li').length>5");
    await previewImage('.standing-portrait[alt*="Lewis Hamilton"]',year,'Lewis Hamilton',year===2025?'backdrop':year===2024?'button':'escape',year===2026);
    const expectedTeam=year>=2025?'ferrari':'mercedes';
    assert.match(measurements.at(-1).preview.src,new RegExp('lewishamilton-'+expectedTeam));
    await previewImage('.team-logo img',year,fixtureSeason(year).standings.teams[0].team,'button');
  }
  await clickText('.tabs button','分站成绩');
  await clickText('.rr .rr-main b','Australian');await raceSelected('australia',2024);
  for(const width of [1280,1024]) {
    win.setContentSize(width,860);await pause(120);
    const before=await geometry('results before preview '+width,'.table-wrap');
    await previewImage('.race-portrait img',2024,'Lewis Hamilton','escape');
    const after=await geometry('results after preview '+width,'.table-wrap');
    assert.equal(after.width,before.width,'preview close preserves table width');
    assert.equal(after.scrollWidth,before.scrollWidth,'preview does not increase table overflow');
    assert.deepEqual(after.rows,before.rows,'preview does not alter result row sizing');
    await shot('results-'+width);
  }
  await clickText('.tabs button','H2H 车手对比');
  await previewImage('.h2h .portrait img',2024,'Lewis Hamilton','escape',true);
  checks.push('current/historical driver and team assets enlarge with matching year/name; Hamilton Ferrari2025 versus Mercedes2024 stays correct; native Enter/Tab/Escape, close button and backdrop restore focus; result/H2H portraits work and table geometry stays stable1024/1280');
}

async function finish(code,error) {
  if(finished)return;finished=true;clearTimeout(watchdog);
  if(error&&win&&!win.isDestroyed())await Promise.race([shot('failure').catch(()=>{}),pause(2000)]);
  writeFileSync(join(output,'report.json'),JSON.stringify({passed:code===0,distribution,fixture:'Local official schedule dates + explicitly synthetic result rows; clock controlled in renderer',checks,measurements,requests,responses,rendererErrors,blockedExternal,error},null,2));
  if(win&&!win.isDestroyed())win.destroy();
  server?.close();app.exit(code);
}
app.whenReady().then(async()=>{
  console.log('app ready');
  server=createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost');
    const json=data=>{res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(data));};
    if(url.pathname==='/f1/season') {
      const year=Number(url.searchParams.get('year'));requests.push({year,at:Date.now()});
      if(failOnce.delete(year)){res.statusCode=503;json({error:'Simulated one-time offline result service'});return;}
      setTimeout(()=>{responses.push({year,at:Date.now()});const data=structuredClone(fixtureSeason(year));for(const race of data.races)race.resultsIncomplete=false;json(data);},delays.get(year)||20);return;
    }
    if(url.pathname==='/f1/data'||url.pathname==='/f1/sync'){json(currentFixture);return;}
    if(url.pathname==='/f1/check'){json({data:currentFixture,changed:false,offline:false});return;}
    if(url.pathname.startsWith('/f1/')){json({ok:true,status:200});return;}
    if(url.pathname.startsWith('/api/')){res.statusCode=503;json({error:'Offline UI fixture'});return;}
    const file=resolve(distribution,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));
    if(!file.startsWith(distribution+sep)||!existsSync(file)){res.statusCode=404;res.end();return;}
    res.setHeader('Content-Type',mime[extname(file)]||'application/octet-stream');
    if(extname(file)==='.html') {
      const now=Date.parse(url.searchParams.get('testNow')||fixedDate);
      const clock=`<script>(()=>{const RealDate=Date;window.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[${now}]));}static now(){return ${now};}};})();</script>`;
      res.end(readFileSync(file,'utf8').replace('<head>','<head>'+clock));
    }else res.end(readFileSync(file));
  });
  await new Promise(done=>server.listen(0,'127.0.0.1',done));base=`http://127.0.0.1:${server.address().port}/`;
  console.log('fixture server',base);
  ipcMain.handle('win:when-visible',()=>{});ipcMain.handle('win:is-maximized',()=>false);
  win=new BrowserWindow({width:1280,height:860,useContentSize:true,show:false,frame:false,webPreferences:{preload:resolve('electron/preload.cjs'),contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
  win.webContents.setAudioMuted(true);
  win.webContents.session.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(details,done)=>{
    const external=new URL(details.url).origin!==new URL(base).origin;
    if(external)blockedExternal.push({url:details.url,type:details.resourceType});done({cancel:external});
  });
  win.webContents.on('render-process-gone',(_event,details)=>rendererErrors.push(details));
  win.webContents.on('console-message',(_event,details)=>{if(/Uncaught|Unhandled.*Error|Unhandled Promise Rejection/i.test(details.message))rendererErrors.push(details.message);});
  await win.loadURL('about:blank');
  win.webContents.debugger.attach('1.3');
  console.log('debugger attached');
  await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  console.log('focus emulated');
  await win.webContents.debugger.sendCommand('Emulation.setTimezoneOverride',{timezoneId:'Asia/Shanghai'});
  console.log('timezone configured');
  try {
    await preservedSelection();await calendarOrdering();await imagePreviews();await completeWeekendResults();
    assert.deepEqual(rendererErrors,[],'unexpected renderer errors');
    await finish(0);
  }catch(error){await finish(1,String(error.stack||error));}
}).catch(error=>finish(1,String(error.stack||error)));
