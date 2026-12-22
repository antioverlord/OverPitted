import { createHash, randomUUID } from 'node:crypto'
import { inflateSync, brotliDecompressSync } from 'node:zlib'
import { identifyLiveRoom } from './live-rooms.mjs'
import { normalizeMessageEmotes } from '../src/lib/live-emotes.js'
import { encodeDouyu, decodeDouyu } from './live-douyu-protocol.mjs'

// Independent implementations of the public guest protocols. No account cookie,
// send-message operation, or third-party player script is used.
const MAX_PACKET = 2 * 1024 * 1024
const MAX_EXPANDED = 8 * 1024 * 1024
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
// WBI protocol permutation, first 32 positions of its public 64-position table.
const WBI_ORDER = [46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49, 33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13]
let visitorCache

export function signBilibiliQuery(parameters, imageKey, subKey, now = Date.now()) {
  const source = imageKey + subKey
  if (source.length < 64) throw new Error('B 站弹幕签名参数不完整')
  const key = WBI_ORDER.map(index => source[index]).join('')
  const values = { ...parameters, wts: Math.floor(now / 1000) }
  const query = Object.keys(values).sort().map(name => `${encodeURIComponent(name)}=${encodeURIComponent(String(values[name]).replace(/[!'()*]/g, ''))}`).join('&')
  return `${query}&w_rid=${createHash('md5').update(query + key).digest('hex')}`
}

export function encodeDanmakuPacket(operation, data = '', sequence = 1, version = 1) {
  const body = Buffer.isBuffer(data) ? data : Buffer.from(typeof data === 'string' ? data : JSON.stringify(data))
  const frame = Buffer.alloc(16 + body.length)
  frame.writeUInt32BE(frame.length, 0)
  frame.writeUInt16BE(16, 4)
  frame.writeUInt16BE(version, 6)
  frame.writeUInt32BE(operation, 8)
  frame.writeUInt32BE(sequence >>> 0, 12)
  body.copy(frame, 16)
  return frame
}

export function decodeDanmakuPackets(input, platform = 'bilibili') {
  const packets = []
  let expanded = 0
  function read(buffer, depth) {
    if (depth > 4 || buffer.length > MAX_EXPANDED || (expanded += buffer.length) > MAX_EXPANDED) throw new Error('弹幕数据超过限制')
    for (let offset = 0; offset < buffer.length;) {
      if (buffer.length - offset < 16) throw new Error('弹幕数据包不完整')
      const size = buffer.readUInt32BE(offset)
      const header = buffer.readUInt16BE(offset + 4)
      const version = buffer.readUInt16BE(offset + 6)
      const operation = buffer.readUInt32BE(offset + 8)
      if (header < 16 || size < header || size > MAX_PACKET || offset + size > buffer.length) throw new Error('弹幕数据包长度无效')
      const body = buffer.subarray(offset + header, offset + size)
      if (platform === 'bilibili' && (version === 2 || version === 3)) {
        const unpack = version === 2 ? inflateSync : brotliDecompressSync
        read(unpack(body, { maxOutputLength: MAX_EXPANDED - expanded }), depth + 1)
      } else if (platform === 'qie' && operation === 9) {
        read(body, depth + 1)
      } else {
        if (packets.length >= 2000) throw new Error('弹幕数据条数超过限制')
        packets.push({ operation, version, body })
      }
      offset += size
    }
  }
  const buffer = Buffer.from(input)
  if (buffer.length > MAX_PACKET) throw new Error('弹幕数据超过限制')
  read(buffer, 0)
  return packets
}

function text(value, limit) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, limit) : ''
}
function color(value) {
  if (typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase()
  if (value === undefined || value === null || value === '') return '#ffffff'
  const number = Number(value)
  return Number.isInteger(number) && number >= 0 && number <= 0xffffff ? `#${number.toString(16).padStart(6, '0')}` : '#ffffff'
}
function timestamp(value, receivedAt) {
  const number = Number(value)
  const millis = number < 1e12 ? number * 1000 : number
  return Number.isFinite(millis) && millis > 946684800000 && millis <= receivedAt + 300000 ? millis : receivedAt
}

export function normalizeDanmaku(platform, packet, receivedAt = Date.now()) {
  let payload
  try { payload = JSON.parse(packet.body.toString('utf8')) } catch { return null }
  let content, user, tint, time, id
  let emotes = [], emoteKind
  if (platform === 'bilibili' && packet.operation === 5 && /^DANMU_MSG(?::|$)/.test(payload.cmd || '')) {
    const info = payload.info
    if (!Array.isArray(info)) return null
    content = info[1]; user = info[2]?.[1]; tint = info[0]?.[3]; time = info[0]?.[4]
    id = info[0]?.[5]
    const extraValue = info[0]?.[15]?.extra
    let extra = extraValue && typeof extraValue === 'object' ? extraValue : {}
    if (typeof extraValue === 'string') { try { extra = JSON.parse(extraValue) } catch { extra = {} } }
    emotes = normalizeMessageEmotes(Object.entries(extra?.emots || {}).slice(0, 31).map(([text, value]) => ({ text, url: value?.url })))
    const wholeImage = normalizeMessageEmotes([{ text: content, url: info[0]?.[13]?.url }])[0]
    if (wholeImage) { emotes.unshift(wholeImage); emoteKind = 'image' }
    else if (emotes.length) emoteKind = 'inline'
  } else if (platform === 'qie' && packet.operation === 2000) {
    content = payload.msg?.content; user = payload.from?.n; tint = payload.msg?.color
    time = payload.msg?.timestamp ?? payload.timestamp ?? payload.time
    id = payload.msg?.id
  } else if (platform === 'douyu' && payload.type === 'chatmsg') {
    content = payload.txt; user = payload.nn; id = payload.cid;
    tint = ['#ffffff','#ff0000','#1e87f0','#7ac84b','#ff7f00','#9b39f4','#ff69b4'][Number(payload.col)] || '#ffffff';
    time = receivedAt;
  } else return null
  content = text(content, 1000)
  if (!content.trim()) return null
  user = text(user, 100) || '观众'
  time = timestamp(time, receivedAt)
  const key = id && String(id) !== '0' && ['string', 'number'].includes(typeof id) ? String(id).slice(0, 120) : createHash('sha256').update(`${user}\0${time}\0${content}`).digest('hex').slice(0, 24)
  return { type: 'message', id: `${platform}:${key}`, text: content, user, color: color(tint), timestamp: time,
    ...(emotes.length ? { emotes, emoteKind: emoteKind || 'inline' } : {}) }
}

async function getJson(url, { signal, fetchImpl, cookie, referer }) {
  const timeout = AbortSignal.timeout(10000)
  const response = await fetchImpl(url, {
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: { 'User-Agent': UA, Referer: referer, ...(cookie ? { Cookie: cookie } : {}) },
  })
  if (!response.ok) throw new Error(`弹幕服务请求失败（HTTP ${response.status}）`)
  const body = await response.text()
  if (body.length > MAX_PACKET) throw new Error('弹幕服务响应超过限制')
  return JSON.parse(body)
}

async function biliVisitor(options) {
  const canCache = options.fetchImpl === globalThis.fetch
  if (canCache && visitorCache && visitorCache.expires > Date.now()) return visitorCache
  const [nav, finger] = await Promise.all([
    getJson('https://api.bilibili.com/x/web-interface/nav', options),
    getJson('https://api.bilibili.com/x/frontend/finger/spi', options),
  ])
  const image = nav.data?.wbi_img
  const imageKey = image?.img_url?.split('/').pop()?.split('.')[0]
  const subKey = image?.sub_url?.split('/').pop()?.split('.')[0]
  const buvid = finger.data?.b_3
  if (!/^[a-z0-9]{32}$/i.test(imageKey || '') || !/^[a-z0-9]{32}$/i.test(subKey || '') || !/^[a-z0-9-]{1,128}$/i.test(buvid || '')) throw new Error('暂时无法获取 B 站访客弹幕连接')
  const visitor = { imageKey, subKey, buvid, expires: Date.now() + 30 * 60 * 1000 }
  if (canCache) visitorCache = visitor
  return visitor
}

export async function resolveDanmakuConnection(raw, { signal, fetchImpl = globalThis.fetch, attempt = 0 } = {}) {
  const room = identifyLiveRoom(raw)
  if (!room?.roomId || !['bilibili', 'qie', 'douyu'].includes(room.platform)) throw new Error('此平台暂不支持独立弹幕连接')
  const options = { signal, fetchImpl, referer: room.url }
  if (room.platform === 'douyu') {
    const body = await getJson(`https://open.douyucdn.cn/api/RoomApi/room/${room.roomId}`,options);
    const rid = String(body?.data?.room_id || '');
    if (body?.error !== 0 || !/^\d{1,20}$/.test(rid)) throw new Error('无法确认斗鱼房间');
    return {platform:'douyu',endpoint:'wss://danmuproxy.douyu.com:8506/',heartbeat:30000,auth:{roomid:rid}};
  }
  if (room.platform === 'qie') {
    const info = await getJson('https://p7api.qiecdn.com/api/v1/comet/list?client_type=pc_web', options)
    const nodes = (info.nodes || []).filter(host => typeof host === 'string' && /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.qiecdn\.com$/i.test(host))
    if (!nodes.length) throw new Error('企鹅体育暂未提供弹幕服务器')
    return { platform: 'qie', endpoint: `wss://${nodes[attempt % nodes.length]}/sub`, heartbeat: 30000,
      auth: { uid: 0, token: '', roomId: `online://${room.roomId}`, deviceId: randomUUID(), platform: 'pc_web', unAccepts: [] } }
  }
  const [init, visitor] = await Promise.all([
    getJson(`https://api.live.bilibili.com/room/v1/Room/room_init?id=${room.roomId}`, options),
    biliVisitor(options),
  ])
  const roomId = Number(init.data?.room_id)
  if (init.code !== 0 || !Number.isSafeInteger(roomId) || roomId <= 0) throw new Error('B 站直播间不存在或暂时无法访问')
  const query = signBilibiliQuery({ id: roomId, type: 0, web_location: '444.8' }, visitor.imageKey, visitor.subKey)
  const info = await getJson(`https://api.live.bilibili.com/xlive/web-room/v1/index/getDanmuInfo?${query}`, { ...options, cookie: `buvid3=${visitor.buvid}` })
  if (info.code !== 0 || !info.data?.token) {
    visitorCache = undefined
    throw new Error(`B 站暂未允许连接弹幕（${info.code ?? '响应异常'}），请稍后重试`)
  }
  const hosts = (info.data.host_list || []).filter(node => /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.chat\.bilibili\.com$/i.test(node?.host || '') && [443, 2245].includes(Number(node.wss_port)))
  if (!hosts.length) throw new Error('B 站暂未提供弹幕服务器')
  const node = hosts[attempt % hosts.length]
  return { platform: 'bilibili', endpoint: `wss://${node.host}:${node.wss_port}/sub`, heartbeat: 30000,
    auth: { uid: 0, roomid: roomId, protover: 3, platform: 'web', type: 2, key: info.data.token, buvid: visitor.buvid } }
}

export function openDanmaku(raw, { onEvent, signal, fetchImpl = globalThis.fetch, WebSocketImpl = globalThis.WebSocket, resolveConnection = resolveDanmakuConnection, retryDelays = [2000, 5000, 10000, 20000, 30000] } = {}) {
  const controller = new AbortController()
  let socket, retryTimer, heartbeatTimer, handshakeTimer, closed = false, failures = 0, sequence = 0, lastMessage = 0
  let connectionGeneration = 0
  const emit = value => { if (!closed) onEvent?.(value) }
  const status = (state, message) => emit({ type: 'status', state, ...(message ? { message } : {}) })
  function clearConnection() {
    connectionGeneration++
    clearInterval(heartbeatTimer); clearTimeout(handshakeTimer)
    if (socket) { socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null; try { socket.close() } catch {} socket = undefined }
  }
  function close() {
    if (closed) return
    closed = true
    controller.abort()
    clearTimeout(retryTimer)
    clearConnection()
    signal?.removeEventListener('abort', close)
  }
  function reconnect(message) {
    if (closed) return
    clearConnection()
    if (failures >= retryDelays.length) { status('error', message || '弹幕连接中断，请重试'); return }
    const delay = retryDelays[failures++]
    status('reconnecting', message || '弹幕连接中断，正在重连')
    retryTimer = setTimeout(connect, delay)
    retryTimer.unref?.()
  }
  async function connect() {
    if (closed) return
    const generation = ++connectionGeneration
    try {
      const info = await resolveConnection(raw, { signal: controller.signal, fetchImpl, attempt: failures })
      if (closed || generation !== connectionGeneration) return
      socket = new WebSocketImpl(info.endpoint)
      socket.binaryType = 'arraybuffer'
      const current = socket
      const active = () => !closed && current === socket && generation === connectionGeneration
      let authenticated = false, connectedAt = 0, remaining = Buffer.alloc(0)
      const send = (op, body) => {
        if (!active() || current.readyState !== 1) return;
        const fields = op === 7 ? {type:'loginreq',roomid:info.auth.roomid} : op === 1 ? {type:'joingroup',rid:info.auth.roomid,gid:-9999} : {type:'mrkl'};
        current.send(info.platform === 'douyu' ? encodeDouyu(fields) : encodeDanmakuPacket(op,body,++sequence));
      }
      handshakeTimer = setTimeout(() => { if (active()) reconnect('弹幕服务器连接超时') }, 12000)
      handshakeTimer.unref?.()
      current.onopen = () => { if (active()) send(7, info.auth) }
      current.onmessage = event => {
        if (!active()) return
        try {
          lastMessage = Date.now()
          let packets;
          if (info.platform === 'douyu') {
            const decoded = decodeDouyu(Buffer.concat([remaining,Buffer.from(event.data)])); remaining=decoded.rest;
            packets = decoded.messages.map(body=>({operation:body.type === 'loginres' ? 8 : 5,body:Buffer.from(JSON.stringify(body.type === 'loginres' ? {code:0} : body))}));
          } else packets = decodeDanmakuPackets(event.data,info.platform);
          for (const packet of packets) {
            if (packet.operation === 8) {
              const auth = JSON.parse(packet.body.toString('utf8'))
              if ((info.platform === 'qie' ? auth.status : auth.code) !== 0) { reconnect('平台暂未允许连接弹幕，请稍后重试'); return }
              if (authenticated) continue
              authenticated = true; connectedAt = Date.now()
              clearTimeout(handshakeTimer)
              status('connected')
              if (info.platform === 'douyu') send(1,'')
              send(2, '')
              heartbeatTimer = setInterval(() => {
                if (Date.now() - lastMessage > 90000) reconnect('弹幕服务器暂未响应，正在重连')
                else send(2, '')
              }, info.heartbeat)
              heartbeatTimer.unref?.()
            } else if (authenticated) {
              // Reset the retry budget only after a stable connection, so a
              // server that repeatedly accepts then drops us cannot loop fast.
              if (Date.now() - connectedAt >= 60000) failures = 0
              const message = normalizeDanmaku(info.platform, packet)
              if (message) emit(message)
            }
          }
        } catch { reconnect('弹幕数据异常，正在重新连接') }
      }
      current.onerror = () => { if (active()) reconnect('弹幕网络连接失败') }
      current.onclose = () => { if (active()) reconnect('弹幕连接已断开') }
    } catch (error) {
      if (!closed && generation === connectionGeneration) reconnect(error?.message || '弹幕连接失败')
    }
  }
  if (signal?.aborted) { close(); return close }
  signal?.addEventListener('abort', close, { once: true })
  const room = identifyLiveRoom(raw)
  if (!room?.roomId || !['bilibili', 'qie', 'douyu'].includes(room.platform)) status('unsupported', '此平台请使用右侧聊天室')
  else if (!WebSocketImpl) status('error', '弹幕需要新版桌面应用，或 Node.js 22 及以上版本的服务端')
  else { status('connecting'); void connect() }
  return close
}

export function handleDanmakuRequest(req, res) {
  const url = new URL(req.url, 'http://localhost')
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' })
  res.flushHeaders?.()
  const controller = new AbortController()
  const write = value => {
    if (controller.signal.aborted || res.destroyed || res.writableEnded) return
    // A stalled tab must never accumulate an unbounded queue of chat messages.
    if (res.writableLength > 256 * 1024) { controller.abort(); res.destroy(); return }
    res.write(`data: ${JSON.stringify(value)}\n\n`)
  }
  const close = openDanmaku(url.searchParams.get('url') || '', { signal: controller.signal, onEvent: write })
  const keepAlive = setInterval(() => { if (!res.destroyed && !res.writableEnded) res.write(': keepalive\n\n') }, 20000)
  keepAlive.unref?.()
  const cleanup = () => { clearInterval(keepAlive); controller.abort(); close() }
  // IncomingMessage's `close` also fires when an ordinary GET finishes reading;
  // the response socket is the lifetime of an EventSource subscription.
  res.once('close', cleanup)
  req.once('aborted', cleanup)
}
