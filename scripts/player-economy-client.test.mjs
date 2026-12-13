import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const cards = ['common','rare','epic','uncommon','skin','legendary'].map((rarity,i) => ({id:`card-${i}`,name:`Card ${i}`,driver:'Driver',team:'Team',series:'2026',number:`${i}`,rarity,image:`/cards/${i}.webp`,sourceUrl:'',imageUrl:''}));
const directoryCards = [{ ...cards[0], id: 'card-missing', image: '', imageStatus: 'missing' }, { ...cards[0], id: 'card-blank', image: '' }, ...cards];
const compiled = await build({
  stdin: { contents: "export * from './src/stores/gacha'; export * from './src/stores/multiplayer'; export { emptyGacha, prepareDraw } from './src/data/gacha';", resolveDir: process.cwd() },
  bundle:true, write:false, format:'esm', platform:'node', define:{'import.meta.env.DEV':'false'},
  plugins:[{name:'client-env',setup(plugin){
    plugin.onResolve({filter:/topps-cards\.json$/},()=>({path:'builtin',namespace:'fixture'}));
    plugin.onResolve({filter:/^\.\/predict$/},()=>({path:'predict',namespace:'fixture'}));
    plugin.onResolve({filter:/^\.\/runtime$/},()=>({path:'runtime',namespace:'fixture'}));
    plugin.onResolve({filter:/^\.\/card-catalog$/},()=>({path:'catalog',namespace:'fixture'}));
    plugin.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({resolveDir:process.cwd(),contents:path==='builtin'?`export default ${JSON.stringify(directoryCards)};`:path==='runtime'?'export const isDesktop=false;':path==='predict'?'import {reactive} from "vue"; export const predict=reactive({coins:640});':`export const CARDS=${JSON.stringify(directoryCards)}; export const hasCardImage=card=>!!card&&card.imageStatus!=='missing'&&typeof card.image==='string'&&!!card.image.trim(); export const activeCards=()=>CARDS.filter(hasCardImage); export const refreshCardCatalog=async()=>{};`}));
  }}],
});
const code=compiled.outputFiles[0].text;
let n=0;
const alice={id:'alice',name:'Alice'},bob={id:'bob',name:'Bob'};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};
const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>structuredClone(data)});
const plain=value=>JSON.parse(JSON.stringify(value));
async function fixture(t) {
  const values=new Map([['overpitted.pitcoins.v1','{"coins":640}']]),calls=[];
  const globals=['localStorage','navigator','window','location','fetch'];
  const previous=new Map(globals.map(key=>[key,Object.getOwnPropertyDescriptor(globalThis,key)]));
  let handler=()=>{throw new Error('Unexpected fetch');};
  const props={
    localStorage:{getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)},
    navigator:{locks:{request:async(_key,fn)=>fn()}},window:new EventTarget(),location:{origin:'https://client.test',port:''},
    fetch:async(url,options)=>{const call={url,options,body:options.body?JSON.parse(options.body):undefined};calls.push(call);return handler(call);},
  };
  for(const [key,value]of Object.entries(props))Object.defineProperty(globalThis,key,{configurable:true,value});
  t.after(()=>{for(const [key,d]of previous){if(d)Object.defineProperty(globalThis,key,d);else delete globalThis[key];}});
  const store=await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}#${n++}`);
  const economy=(coins=10000,revision=0,gacha=store.emptyGacha())=>({coins,revision,gacha});
  const state=(user=alice,econ=economy())=>({now:Date.now(),user,points:0,redemptionCoins:0,redemptions:[],economy:econ,rounds:[],leaderboard:[],season:2026,seasons:[2026]});
  const respond=fn=>{handler=fn;};
  const login=async(user=alice,econ=economy())=>{store.online.server='https://server.test';store.online.token=`${user.id}-token`;store.online.user=user;respond(()=>response(state(user,econ)));await store.refreshOnline();};
  const drawn=(request,base=economy())=>{const{next,batch}=store.prepareDraw(base.gacha,request.count,cards,{local:base.coins+base.gacha.localSpent-base.gacha.recycledCoins,online:0,account:null},()=>0.9,100,request.requestId);return{economy:economy(base.coins-batch.cost+batch.recycledCoins,base.revision+1,next),cards:batch.cards};};
  return{store,values,calls,respond,login,state,economy,drawn};
}

test('cloud draw uses server balance and collection; local save survives login, account change and logout',async t=>{
  const env=await fixture(t),{store}=env;
  assert.equal((await store.drawCards(1)).ok,true);
  const local=env.values.get('overpitted.gacha.v1'), localCoins=store.availableCoins.value;
  await env.login();assert.equal(store.availableCoins.value,10000);assert.equal(store.gacha.totalDraws,0);
  env.respond(call=>{assert.equal(call.url,'https://server.test/api/gacha/draw');assert.equal(call.options.headers.Authorization,'Bearer alice-token');assert.equal(call.body.revision,0);return response(env.drawn(call.body));});
  const result=await store.drawCards(1);assert.equal(result.ok,true);assert.equal(store.availableCoins.value,9970);assert.equal(store.gacha.totalDraws,1);
  assert.equal(env.values.get('overpitted.gacha.v1'),local,'server draws never overwrite offline archive');
  await env.login(bob,env.economy(300));assert.equal(store.availableCoins.value,300);assert.equal(store.gacha.totalDraws,0);
  store.online.token='';store.online.user=null;store.online.state=null;
  assert.equal(store.availableCoins.value,localCoins);assert.deepEqual(plain(store.gacha),JSON.parse(local));
});

test('offline draws exclude missing and empty images while keeping their directory entries', async t => {
  const env = await fixture(t), { store } = env;
  const random = Math.random;
  let call = 0;
  Math.random = () => ++call % 2 ? 0.9 : 0;
  try {
    const result = await store.drawCards(1);
    assert.equal(result.ok, true);
    assert.equal(store.CARDS.some(card => card.id === 'card-missing'), true);
    assert.equal(store.LOCAL_CARDS.some(card => card.id === 'card-blank'), true);
    assert.equal(store.gacha.history[0].cards[0].cardId, 'card-0');
  } finally { Math.random = random; }
});

test('missing or disconnected server economy never falls back to offline funds',async t=>{
  const env=await fixture(t),{store}=env;await env.login();
  env.respond(()=>{const state=env.state();delete state.economy;return response(state);});await store.refreshOnline();
  assert.equal(store.availableCoins.value,0);assert.equal(store.cloudReady.value,false);assert.equal((await store.drawCards(1)).ok,false);
  assert.equal(env.values.has('overpitted.gacha.v1'),false);
  await env.login();store.online.connected=false;
  const calls=env.calls.length;assert.equal((await store.drawCards(1)).ok,false);assert.equal(env.calls.length,calls);
});

test('unknown network outcome retries same request and resolves even after refreshed zero balance',async t=>{
  const env=await fixture(t),{store}=env;await env.login(alice,env.economy(30));
  let first,committed;env.respond(call=>{first=call.body;committed=env.drawn(first,env.economy(30));throw new Error('connection lost after commit');});
  assert.equal((await store.drawCards(1)).ok,false);assert.equal(store.pendingDrawCount.value,1);
  env.respond(()=>response(env.state(alice,committed.economy)));await store.refreshOnline();assert.equal(store.availableCoins.value,0);
  env.respond(call=>{assert.deepEqual(call.body,first);return response(committed);});
  assert.equal((await store.drawCards(1)).ok,true);assert.equal(store.availableCoins.value,0);assert.equal(store.gacha.totalDraws,1);assert.equal(store.pendingDrawCount.value,null);
  assert.equal([...env.values.keys()].some(key=>key.startsWith('overpitted.pending-draw:')),false);
});

test('a pending 100-card box restores on login and retries the same purchase after a lost response', async t => {
  const env = await fixture(t), { store } = env;
  const initial = env.economy(3000);
  await env.login(alice, initial);
  let request, confirmed, commits = 0;
  env.respond(call => {
    request = call.body; assert.equal(request.count, 100);
    confirmed = env.drawn(request, initial); commits++;
    throw new Error('lost box response after commit');
  });
  assert.equal((await store.drawCards(100)).ok, false);
  assert.equal(store.pendingDrawCount.value, 100);
  const pendingKey = [...env.values.keys()].find(key => key.startsWith('overpitted.pending-draw:'));
  assert.deepEqual(JSON.parse(env.values.get(pendingKey)), request);
  store.online.token = ''; store.online.user = null; store.online.state = null;
  await env.login(alice, confirmed.economy);
  assert.equal(store.pendingDrawCount.value, 100);
  assert.ok(store.availableCoins.value < 3000);
  const calls = env.calls.length;
  assert.equal((await store.drawCards(10)).ok, false);
  assert.equal(env.calls.length, calls, 'a different product must not replace the pending box');
  env.respond(call => { assert.deepEqual(call.body, request); return response(confirmed); });
  const resolved = await store.drawCards(100);
  assert.equal(resolved.ok, true); assert.equal(resolved.cards.length, 100);
  assert.equal(commits, 1); assert.equal(store.gacha.totalDraws, 100); assert.equal(store.gacha.localSpent, 3000);
  assert.equal(store.gacha.history.length, 1); assert.equal(store.availableCoins.value, confirmed.economy.coins);
  assert.equal(store.pendingDrawCount.value, null); assert.equal(env.values.has(pendingKey), false);
  assert.equal(env.values.has('overpitted.gacha.v1'), false, 'online purchase does not overwrite local collection');
});

test('stale HTTP conflicts refresh balance and clear pending draw without changing local save',async t=>{
  const env=await fixture(t),{store}=env;await env.login();
  env.respond(call=>call.url.endsWith('/state')?response(env.state(alice,env.economy(25,2))):response({error:'账号资产已更新'},409));
  const result=await store.drawCards(1);assert.equal(result.ok,false);assert.match(result.error,/已更新/);
  assert.equal(store.availableCoins.value,25);assert.equal(store.gacha.totalDraws,0);assert.equal(store.pendingDrawCount.value,null);assert.equal(env.values.has('overpitted.gacha.v1'),false);
});

test('a late cloud draw cannot expose cards or credit a new account, token or server',async t=>{
  const env=await fixture(t),{store}=env;
  for(const field of ['user','token','server']){
    await env.login();const pending=deferred(),started=deferred();let request;
    env.respond(call=>{request=call.body;started.resolve();return pending.promise;});
    const drawing=store.drawCards(1);await started.promise;
    if(field==='user')store.online.user=bob;
    if(field==='token')store.online.token='new-token';
    if(field==='server')store.online.server='https://other.test';
    assert.equal(store.availableCoins.value,0);assert.equal(store.gacha.totalDraws,0);
    pending.resolve(response(env.drawn(request)));const result=await drawing;
    assert.equal(result.ok,false);assert.match(result.error,/原账号/);assert.equal(store.gacha.totalDraws,0);
  }
});

test('a stale state response cannot overwrite confirmed draw or admin balance revision',async t=>{
  const env=await fixture(t),{store}=env;await env.login();const pending=deferred(),started=deferred();
  env.respond(call=>{if(call.url.endsWith('/state')){started.resolve();return pending.promise;}return response(env.drawn(call.body));});
  const refreshing=store.refreshOnline();await started.promise;assert.equal((await store.drawCards(1)).ok,true);
  pending.resolve(response(env.state()));await refreshing;
  assert.equal(store.availableCoins.value,9970);assert.equal(store.gacha.totalDraws,1);
  env.respond(()=>response(env.state(alice,env.economy(7,2,plain(store.gacha)))));await store.refreshOnline();
  assert.equal(store.availableCoins.value,7,'higher revision can reduce exact balance');
});

test('malformed server collection is rejected without resetting confirmed wallet',async t=>{
  const env=await fixture(t),{store}=env;await env.login();
  env.respond(()=>response(env.state(alice,{revision:1,coins:500,gacha:{version:3}})));
  await assert.rejects(store.refreshOnline(),/存档/);assert.equal(store.availableCoins.value,10000);assert.equal(store.cloudReady.value,false);
});

test('online rules update displayed odds and draw version while offline mode keeps its defaults', async t => {
  const env = await fixture(t), { store } = env;
  const config = { revision: 4, rates: { common: 50, rare: 20, epic: 15, uncommon: 10, skin: 4, legendary: 1 } };
  await env.login(alice, { ...env.economy(), gachaConfig: config });
  assert.deepEqual(plain(store.activeGachaConfig.value), config);
  env.respond(call => {
    assert.equal(call.body.configRevision, 4);
    const result = env.drawn(call.body); result.economy.gachaConfig = config;
    return response(result);
  });
  assert.equal((await store.drawCards(1)).ok, true);
  assert.deepEqual(plain(store.activeGachaConfig.value), config);
  store.online.token = ''; store.online.user = null;
  assert.equal(store.activeGachaConfig.value.rates.common, 75.17);
  assert.equal(Object.hasOwn(store.activeGachaConfig.value, 'pity'), false);
});

test('changed server rules block stale draw, refresh displayed configuration and retain balance', async t => {
  const env = await fixture(t), { store } = env;
  const config = { revision: 4, rates: { common: 50, rare: 20, epic: 15, uncommon: 10, skin: 4, legendary: 1 } };
  await env.login(alice, { ...env.economy(), gachaConfig: config });
  const updated = { ...config, revision: 5, rates: { ...config.rates, common: 40, rare: 30 } };
  env.respond(call => call.url.endsWith('/state') ? response(env.state(alice, { ...env.economy(), gachaConfig: updated })) : response({ error: '抽卡概率已更新' }, 409));
  assert.equal((await store.drawCards(1)).ok, false);
  assert.deepEqual(plain(store.activeGachaConfig.value), updated);
  assert.equal(store.availableCoins.value, 10000); assert.equal(store.pendingDrawCount.value, null);
});

test('out-of-order wallet and rule responses retain both independently increasing revisions', async t => {
  const env = await fixture(t), { store } = env;
  const config = { revision: 4, rates: { common: 50, rare: 20, epic: 15, uncommon: 10, skin: 4, legendary: 1 } };
  await env.login(alice, { ...env.economy(), gachaConfig: config });
  const pending = deferred(), started = deferred();
  env.respond(() => { started.resolve(); return pending.promise; });
  const oldRefresh = store.refreshOnline(); await started.promise;
  const newer = { ...config, revision: 5, rates: { ...config.rates, common: 40, rare: 30 } };
  env.respond(() => response(env.state(alice, { ...env.economy(), gachaConfig: newer })));
  await store.refreshOnline();
  pending.resolve(response(env.state(alice, { ...env.economy(), gachaConfig: config }))); await oldRefresh;
  assert.equal(store.activeGachaConfig.value.revision, 5);
  const session = store.currentOnlineSession();
  store.applyEconomy({ ...env.economy(9800, 2), gachaConfig: config }, session, alice.id);
  assert.equal(store.availableCoins.value, 9800); assert.equal(store.activeGachaConfig.value.revision, 5);
  store.applyEconomy({ ...env.economy(), gachaConfig: { ...newer, revision: 6 } }, session, alice.id);
  assert.equal(store.availableCoins.value, 9800); assert.equal(store.activeGachaConfig.value.revision, 6);
});

test('topbar and collection react when login state arrives after an intermediate render', async t => {
  const env = await fixture(t), { store } = env;
  const pending = deferred(), started = deferred();
  store.online.server = 'https://server.test';
  env.respond(call => {
    if (call.url.endsWith('/login')) return response({ token: 'alice-token', user: alice });
    if (call.url.endsWith('/state')) { started.resolve(); return pending.promise; }
    throw new Error('Unexpected request');
  });
  const login = store.authenticate('Alice', 'synthetic-password', false);
  await started.promise;
  assert.equal(store.availableCoins.value, 0, 'render the topbar while the new session is awaiting its state');
  assert.equal(store.cloudReady.value, false);
  assert.equal(store.gacha.totalDraws, 0);
  const drawn = env.drawn({ count: 1, requestId: 'existing-server-draw' });
  pending.resolve(response(env.state(alice, env.economy(10500, 3, drawn.economy.gacha))));
  await login;
  assert.equal(store.availableCoins.value, 10500, 'reactive session binding invalidates the cached zero');
  assert.equal(store.cloudReady.value, true);
  assert.equal(store.gacha.totalDraws, 1);
  assert.deepEqual(plain(store.gacha.collection), drawn.economy.gacha.collection);
});
