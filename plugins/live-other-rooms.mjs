import { createHash, randomInt } from 'node:crypto';
const md5 = value => createHash('md5').update(value).digest('hex');
const auto = { id:'auto', label:'自动', available:true };

// Read a JSON literal embedded in a script without evaluating remote JavaScript.
export function pageJson(page, marker) {
  const match = marker.exec(page);
  if (!match || page.length > 4 * 1024 * 1024) return null;
  const start = match.index + match[0].length;
  let depth = 0, quoted = false, escape = false;
  for (let i = start; i < Math.min(page.length,start+1024*1024); i++) {
    const c = page[i];
    if (quoted) { if (escape) escape = false; else if (c === '\\') escape = true; else if (c === '"') quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === '{' || c === '[') { if (++depth > 64) return null; }
    else if (c === '}' || c === ']') { if (--depth === 0) { try { return JSON.parse(page.slice(start,i+1)); } catch { return null; } } }
    else if (!depth && !/\s/.test(c)) return null;
  }
  return null;
}
export function parseHuyaRoom(page) {
  const info = pageJson(page,/\bTT_ROOM_DATA\s*=\s*/);
  const stream = pageJson(page,/\bstream\s*:\s*/);
  return { roomId: /^\d+$/.test(String(info?.profileRoom)) ? String(info.profileRoom) : '',
    live: info?.state === 'ON' ? 'live' : ['OFF','REPLAY'].includes(info?.state) ? 'offline' : 'unknown',
    title: String(info?.introduction || '').slice(0,300), anchor: String(info?.nick || '').slice(0,100), stream };
}
export function parseDouyuRoom(body) {
  const d = body?.error === 0 ? body.data : null;
  if (!d || !/^\d{1,20}$/.test(String(d.room_id))) return null;
  return { roomId:String(d.room_id), title:String(d.room_name || '').slice(0,300), anchor:String(d.owner_name || '').slice(0,100),
    live: String(d.room_status) === '1' ? 'live' : String(d.room_status) === '2' ? 'offline' : 'unknown' };
}
export function parseKickRoom(data) {
  if (!data || typeof data.slug !== 'string' || !/^[\w-]{1,80}$/.test(data.slug) || !Number.isSafeInteger(data.id)) return null;
  return {roomId:data.slug,title:String(data.livestream?.session_title || '').slice(0,300),anchor:String(data.user?.username || data.slug).slice(0,100),
    live:data.livestream === null ? 'offline' : data.livestream?.id ? 'live' : 'unknown'};
}
export async function fetchKickJson(channel,{signal}={}) {
  const timeout=AbortSignal.timeout(8000);
  // Use the runtime's normal HTTP client identity for this JSON endpoint.
  const response=await fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(channel)}`,{headers:{Accept:'application/json'},signal:signal?AbortSignal.any([signal,timeout]):timeout});
  if(!response.ok)throw new Error(`Kick 请求失败（HTTP ${response.status}）`);
  return response.json();
}

export function huyaAuth(name, anti, now = Date.now(), user = randomInt(12340000,12350000)) {
  const p = new URLSearchParams(anti.replace(/&amp;/g,'&'));
  let template;
  try { template = Buffer.from(decodeURIComponent(p.get('fm') || ''),'base64').toString('utf8'); } catch { return ''; }
  if (!template.includes('$0') || template.length > 4096 || !/^[\w-]{1,256}$/.test(name)) return '';
  const t = p.get('t') || '100', ctype = p.get('ctype') || 'huya_live';
  const u = BigInt(user), low = u & 0xffffffffn;
  const uid = t === '103' ? u : (u & 0xffffffff00000000n) | ((low << 8n | low >> 24n) & 0xffffffffn);
  const seq = String(u + BigInt(now));
  let time = p.get('wsTime') || '';
  if (!/^[a-f\d]{1,12}$/i.test(time)) return '';
  if (parseInt(time,16) < Math.floor(now/1000)+1200) time = (Math.floor(now/1000)+86400).toString(16);
  const values = [String(uid),name,md5(`${seq}|${ctype}|${t}`),time];
  const secret = md5(template.replace(/\$([0-3])/g,(_,i)=>values[Number(i)]));
  const query = new URLSearchParams({wsSecret:secret,wsTime:time,seqid:seq,ctype,ver:'1',fs:p.get('fs')||'bgct',t});
  query.set(t === '103' ? 'uid' : 'u',String(uid));
  if (t === '103') query.set('uuid',String(now % 0xffffffff));
  return query.toString();
}

export function huyaStreams(stream, quality = 'auto') {
  const raw = Array.isArray(stream?.vMultiStreamInfo) ? stream.vMultiStreamInfo.slice(0,100) : [];
  const qualities = [auto,...raw.filter(q => Number.isInteger(q.iBitRate) && q.iBitRate >= 0 && (!q.iCodecType || q.iCodecType === 0)).map(q => ({id:String(q.iBitRate),label:String(q.sDisplayName || '原画').slice(0,50),available:!q.iNeedVip}))];
  const selected = quality === 'auto' ? qualities.find(q=>q.id !== 'auto' && q.available && !/4K|会员|VIP/i.test(q.label)) : qualities.find(q=>q.id === quality && q.available);
  if (!selected) return { qualities, streams:[] };
  const lines = Array.isArray(stream?.data?.[0]?.gameStreamInfoList) ? stream.data[0].gameStreamInfoList.slice(0,100) : [];
  const streams = lines.sort((a,b)=>(Number(b.iWebPriorityRate)||0)-(Number(a.iWebPriorityRate)||0)).flatMap(line=>{
    const auth = huyaAuth(line.sStreamName || '',line.sHlsAntiCode || '');
    if (!auth || typeof line.sHlsUrl !== 'string') return [];
    try {
      const base = new URL(line.sHlsUrl);
      if (!['http:','https:'].includes(base.protocol) || base.username || base.password) return [];
      return [{ url:`${base.href.replace(/\/$/,'')}/${line.sStreamName}.m3u8?${auth}&ratio=${selected.id}`,quality:selected.id }];
    } catch { return []; }
  });
  return {qualities,streams};
}

export function douyuAuth(room,time,seed) {
  if (typeof seed?.rand_str !== 'string' || typeof seed.key !== 'string' || !Number.isInteger(seed.enc_time) || seed.enc_time < 0 || seed.enc_time > 10000 || ![0,1].includes(seed.is_special)) throw new Error('斗鱼播放授权格式无效');
  let value = seed.rand_str;
  for (let i=0;i<seed.enc_time;i++) value = md5(value+seed.key);
  return md5(value+seed.key+(seed.is_special ? '' : `${room}${time}`));
}
export async function resolveDouyu(room,quality,{signal,fetchImpl=fetch}={}) {
  const headers = {'User-Agent':'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0.0.0 Safari/537.36',Referer:room.url};
  const active = signal ? AbortSignal.any([signal,AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000);
  const did = '10000000000000000000000000001501';
  const json = async (url,init={}) => { const r=await fetchImpl(url,{...init,headers:{...headers,...init.headers},signal:active}); if(!r.ok)throw new Error(`斗鱼请求失败（${r.status}）`);return r.json(); };
  const seed = await json(`https://www.douyu.com/wgapi/livenc/liveweb/websec/getEncryption?did=${did}`);
  if(seed.error !== 0 || typeof seed.data?.enc_data !== 'string') return {error:'斗鱼暂未提供播放授权'};
  const time = Math.floor(Date.now()/1000), rate = quality === 'auto' ? '0' : quality;
  if (!/^\d{1,5}$/.test(rate)) return {error:'无效的斗鱼画质'};
  const body = new URLSearchParams({did,tt:String(time),enc_data:seed.data.enc_data,auth:douyuAuth(room.roomId,time,seed.data),cdn:'',rate,hevc:'0',fa:'0',ive:'0'});
  const result = await json(`https://www.douyu.com/lapi/live/getH5PlayV1/${room.roomId}`,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body});
  const data = result?.error === 0 ? result.data : null;
  if (!data?.rtmp_url || !data.rtmp_live) return {error:'斗鱼未提供可用直播流，房间可能未开播或需要登录'};
  const url = new URL(`${data.rtmp_url.replace(/\/$/,'')}/${data.rtmp_live.replace(/^\//,'')}`);
  if (!['https:','http:'].includes(url.protocol) || url.username || url.password) return {error:'斗鱼返回的播放地址无效'};
  const qualities = [auto,...(Array.isArray(data.multirates) ? data.multirates.slice(0,50) : []).filter(q=>Number.isInteger(q.rate)).map(q=>({id:String(q.rate),label:String(q.name || q.rate).slice(0,50),available:!q.diamondFan}))];
  const currentQuality = String(data.rate ?? rate);
  if (quality !== 'auto' && currentQuality !== quality) return {error:'平台未开放所选画质，请选择自动画质或其他档位',qualities};
  return {url:url.href,qualities,currentQuality};
}
