import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const snapshot = {season:2026,races:[{raceId:1,title:'Bundled'}],standings:{drivers:[],teams:[]}};
const compiled = await build({
  entryPoints:['src/stores/f1.ts'],bundle:true,write:false,format:'esm',platform:'node',
  define:{'__OVP_DESKTOP__':'true','import.meta.env.DEV':'false'},
  plugins:[{name:'small-snapshot',setup(plugin){
    plugin.onResolve({filter:/data\/f1\.json$/},()=>({path:'snapshot',namespace:'fixture'}));
    plugin.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:`export default ${JSON.stringify(snapshot)};`}));
  }}],
});
let index=0;
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done;});return{promise,resolve};};
const response=data=>({ok:true,json:async()=>structuredClone(data)});
const saved={...snapshot,races:[{raceId:1,title:'Saved locally'}]};
const updated={...snapshot,races:[{raceId:1,title:'Official correction'}]};
async function fixture(t, handler) {
  const globals=['window','fetch'];
  const previous=new Map(globals.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  const window=new EventTarget(),calls=[];
  Object.defineProperty(globalThis,'window',{configurable:true,value:window});
  Object.defineProperty(globalThis,'fetch',{configurable:true,value:async(url,options)=>{calls.push({url,options});return handler(url,options);}});
  t.after(()=>{for(const [key,value] of previous){if(value)Object.defineProperty(globalThis,key,value);else delete globalThis[key];}});
  const store=await import(`data:text/javascript;base64,${Buffer.from(compiled.outputFiles[0].text).toString('base64')}#${index++}`);
  return{store,window,calls};
}

test('local data is visible while the official check is pending, and unchanged data keeps the same reference',async t=>{
  const started=deferred(),check=deferred();
  const {store,calls}=await fixture(t,url=>{
    if(url==='/f1/data')return response(saved);
    assert.equal(url,'/f1/check');started.resolve();return check.promise;
  });
  const boot=store.boot();await started.promise;
  assert.equal(store.f1.data.races[0].title,'Saved locally');
  assert.equal(store.f1.busy,false);
  const local=store.f1.data;
  check.resolve(response({data:saved,changed:false,offline:false}));await boot;
  assert.equal(store.f1.data,local);
  assert.equal(store.f1.sync.state,'synced');
  assert.deepEqual(calls.map(call=>call.url),['/f1/data','/f1/check']);
});

test('official changes replace visible data, while offline checks preserve the local copy',async t=>{
  let offline=false;
  const {store}=await fixture(t,url=>response(url==='/f1/data'?saved:{data:offline?saved:updated,changed:!offline,offline}));
  await store.boot();assert.equal(store.f1.data.races[0].title,'Official correction');
  const latest=store.f1.data;offline=true;
  await store.probeSite();
  assert.equal(store.f1.data,latest);
  assert.equal(store.f1.sync.state,'offline');
});

test('a late background response cannot overwrite a newer manual synchronization',async t=>{
  const check=deferred(),started=deferred();
  const {store}=await fixture(t,url=>{
    if(url==='/f1/data')return response(saved);
    if(url==='/f1/sync')return response(updated);
    started.resolve();return check.promise;
  });
  const boot=store.boot();await started.promise;
  await store.syncNow();
  const manual=store.f1.data;
  check.resolve(response({data:saved,changed:true,offline:false}));await boot;
  assert.equal(store.f1.data,manual);
  assert.equal(store.f1.data.races[0].title,'Official correction');
});

test('returning online joins the pending check and a failed check retains local data',async t=>{
  const check=deferred();
  const {store,window,calls}=await fixture(t,()=>check.promise);
  const request=store.probeSite();
  window.dispatchEvent(new Event('online'));
  window.dispatchEvent(new Event('online'));
  const current=store.f1.data;
  assert.equal(calls.length,1);
  check.resolve({ok:false,status:503});await request;
  assert.equal(store.f1.data,current);
  assert.equal(store.f1.sync.state,'offline');
});
