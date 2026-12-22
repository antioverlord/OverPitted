import test from 'node:test'
import assert from 'node:assert/strict'
import { deflateSync, brotliCompressSync } from 'node:zlib'
import { EventEmitter } from 'node:events'
import {
  encodeDanmakuPacket as frame, decodeDanmakuPackets as decode,
  normalizeDanmaku, signBilibiliQuery, resolveDanmakuConnection, openDanmaku, handleDanmakuRequest,
} from '../plugins/live-danmaku.mjs'

const NOW = 1796515200000
const biliMessage = { cmd: 'DANMU_MSG:4:0:2:2:2:0', info: [[0, 1, 25, 16711680, NOW / 1000, 123], '最后一圈', [0, '观众*']] }
const qieMessage = { from: { u: 10, n: '车迷' }, msg: { id: 'q123', content: '进站了', color: '#42FFAA' }, time: NOW / 1000 }

test('WBI signature matches the documented protocol vector and filters unsupported characters', () => {
  const img = '7cd084941338484aae1ad9425b84077c', sub = '4932caff0ff746eab6f01bf08b70ac45'
  assert.equal(signBilibiliQuery({ foo: '114', bar: '514', zab: 1919810 }, img, sub, 1702204169000), 'bar=514&foo=114&wts=1702204169&zab=1919810&w_rid=8f6f2b5b3d485fe1886cec6a0be8c5d4')
  assert.equal(signBilibiliQuery({ text: "a!'()* b" }, img, sub, NOW), signBilibiliQuery({ text: 'a b' }, img, sub, NOW))
  assert.match(signBilibiliQuery({ text: 'a b' }, img, sub, NOW), /text=a%20b/)
})

test('Bilibili concatenated, zlib and brotli packets preserve message boundaries', () => {
  const messages = Buffer.concat([frame(5, biliMessage, 1, 0), frame(3, Buffer.alloc(4))])
  for (const input of [messages, frame(5, deflateSync(messages), 1, 2), frame(5, brotliCompressSync(messages), 1, 3)]) {
    const result = decode(input)
    assert.equal(result.length, 2)
    assert.deepEqual(normalizeDanmaku('bilibili', result[0], NOW), { type: 'message', id: 'bilibili:123', text: '最后一圈', user: '观众*', color: '#ff0000', timestamp: NOW })
    assert.equal(normalizeDanmaku('bilibili', result[1], NOW), null)
  }
})

test('Qie batch frames decode only chat, excluding gift and system traffic', () => {
  const batch = frame(9, Buffer.concat([frame(2000, qieMessage), frame(2001, { gift: 'not chat' })]))
  const packets = decode(batch, 'qie')
  assert.deepEqual(normalizeDanmaku('qie', packets[0], NOW), { type: 'message', id: 'qie:q123', text: '进站了', user: '车迷', color: '#42ffaa', timestamp: NOW })
  assert.equal(normalizeDanmaku('qie', packets[1], NOW), null)
})

test('Bilibili inline and whole-image room emotes retain their platform image URLs', () => {
  const inline = structuredClone(biliMessage);
  inline.info[0][15] = { extra: JSON.stringify({ emots: { '[笑]': { url: '//i0.hdslb.com/bfs/live/inline.webp' } } }) };
  const sticker = structuredClone(biliMessage);
  sticker.info[0][13] = { url: '//i0.hdslb.com/bfs/live/sticker.webp' };
  assert.deepEqual(normalizeDanmaku('bilibili', decode(frame(5, inline))[0], NOW).emotes, [
    { text: '[笑]', url: 'https://i0.hdslb.com/bfs/live/inline.webp' },
  ]);
  assert.equal(normalizeDanmaku('bilibili', decode(frame(5, sticker))[0], NOW).emoteKind, 'image');
});

test('Malformed, truncated and excessive frames fail instead of looping or allocating indefinitely', () => {
  const sizeZero = frame(5, '{}'); sizeZero.writeUInt32BE(0)
  const shortHeader = frame(5, '{}'); shortHeader.writeUInt16BE(1, 4)
  for (const input of [Buffer.alloc(3), sizeZero, shortHeader, frame(5, '{}').subarray(0, 17)]) assert.throws(() => decode(input))
  const bomb = frame(5, brotliCompressSync(Buffer.alloc(9 * 1024 * 1024)), 1, 3)
  assert.throws(() => decode(bomb))
})

test('Chat normalization bounds text, rejects non-chat, and uses arrival time when server time is invalid', () => {
  const packet = decode(frame(2000, { from: { n: '<b>plain text</b>' }, msg: { content: 'x'.repeat(2000), color: 'url(evil)', id: 0 } }), 'qie')[0]
  const value = normalizeDanmaku('qie', packet, NOW)
  assert.equal(value.text.length, 1000)
  assert.equal(value.color, '#ffffff')
  assert.equal(value.user, '<b>plain text</b>')
  assert.equal(value.timestamp, NOW)
  assert.notEqual(value.id, 'qie:0')
  assert.equal(normalizeDanmaku('bilibili', decode(frame(5, { cmd: 'SEND_GIFT', data: {} }))[0], NOW), null)
  assert.equal(normalizeDanmaku('qie', decode(frame(2000, { msg: { content: ' ' } }))[0], NOW), null)
})

const json = value => ({ ok: true, status: 200, text: async () => JSON.stringify(value) })
function biliFetch(calls, tokenResponse) {
  return async (url, options) => {
    calls.push({ url, options })
    if (url.includes('room_init')) return json({ code: 0, data: { room_id: 987654 } })
    if (url.includes('/nav')) return json({ code: -101, data: { wbi_img: { img_url: 'https://example.com/7cd084941338484aae1ad9425b84077c.png', sub_url: 'https://example.com/4932caff0ff746eab6f01bf08b70ac45.png' } } })
    if (url.includes('/spi')) return json({ code: 0, data: { b_3: 'guest-visitor-123' } })
    if (url.includes('getDanmuInfo')) return json(tokenResponse || { code: 0, data: { token: 'public-guest-token', host_list: [{ host: 'broadcastlv.chat.bilibili.com', wss_port: 2245 }] } })
    throw new Error(`Unexpected URL ${url}`)
  }
}

test('Bilibili canonicalizes short room IDs and requests a signed anonymous connection', async () => {
  const calls = []
  const connection = await resolveDanmakuConnection('https://live.bilibili.com/6', { fetchImpl: biliFetch(calls) })
  assert.equal(connection.auth.roomid, 987654)
  assert.equal(connection.auth.uid, 0)
  assert.equal(connection.auth.buvid, 'guest-visitor-123')
  assert.equal(connection.endpoint, 'wss://broadcastlv.chat.bilibili.com:2245/sub')
  const tokenCall = calls.find(item => item.url.includes('getDanmuInfo'))
  assert.equal(tokenCall.options.headers.Cookie, 'buvid3=guest-visitor-123')
  assert.match(tokenCall.url, /id=987654/)
  assert.match(tokenCall.url, /w_rid=[a-f0-9]{32}/)
})

test('Platform endpoints cannot redirect sockets to unrelated hosts', async () => {
  await assert.rejects(resolveDanmakuConnection('https://live.bilibili.com/6', { fetchImpl: biliFetch([], { code: 0, data: { token: 'x', host_list: [{ host: 'chat.bilibili.com.evil.test', wss_port: 443 }] } }) }), /服务器/)
  await assert.rejects(resolveDanmakuConnection('https://www.qie.tv/123', { fetchImpl: async () => json({ nodes: ['localhost:8080', 'qiecdn.com.evil.test'] }) }), /服务器/)
  let called = false
  await assert.rejects(resolveDanmakuConnection('https://live.bilibili.com.evil.test/6', { fetchImpl: async () => { called = true } }), /支持/)
  assert.equal(called, false)
})

test('Qie uses current sports service, supports migrated URLs, and rotates valid nodes', async () => {
  const connection = await resolveDanmakuConnection('https://live.qq.com/10193696', { attempt: 1, fetchImpl: async url => {
    assert.equal(url, 'https://p7api.qiecdn.com/api/v1/comet/list?client_type=pc_web')
    return json({ nodes: ['node-18-danmaku.qiecdn.com', 'node-19-danmaku.qiecdn.com'] })
  } })
  assert.equal(connection.endpoint, 'wss://node-19-danmaku.qiecdn.com/sub')
  assert.equal(connection.auth.roomId, 'online://10193696')
  assert.equal(connection.auth.uid, 0)
  assert.equal(connection.auth.token, '')
})

test('Bilibili refuses explicit platform rejection with an actionable state', async () => {
  await assert.rejects(resolveDanmakuConnection('https://live.bilibili.com/6', { fetchImpl: biliFetch([], { code: -352 }) }), /-352/)
})

function socketHarness() {
  const instances = []
  class Socket {
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; instances.push(this) }
    open() { this.readyState = 1; this.onopen?.() }
    send(data) { this.sent.push(decode(data)[0]) }
    message(data) { this.onmessage?.({ data }) }
    close() { this.readyState = 3; this.didClose = true; this.onclose?.() }
  }
  const events = []
  const resolveConnection = async () => ({ platform: 'qie', endpoint: 'wss://node.qiecdn.com/sub', auth: { uid: 0, token: '', roomId: 'online://123' }, heartbeat: 30000 })
  return { instances, events, options: { WebSocketImpl: Socket, onEvent: event => events.push(event), resolveConnection, retryDelays: [] } }
}
const flush = () => new Promise(resolve => setImmediate(resolve))

test('Connection authenticates before forwarding chats and sends only login and heartbeat operations', async () => {
  const h = socketHarness()
  const close = openDanmaku('https://www.qie.tv/123', h.options)
  await flush()
  const ws = h.instances[0]; ws.open()
  ws.message(frame(2000, qieMessage))
  assert.equal(h.events.filter(event => event.type === 'message').length, 0)
  ws.message(frame(8, { status: 0 }))
  ws.message(frame(2000, qieMessage))
  assert.deepEqual(ws.sent.map(packet => packet.operation), [7, 2])
  assert.deepEqual(h.events.filter(event => event.type === 'status').map(event => event.state), ['connecting', 'connected'])
  assert.equal(h.events.at(-1).text, '进站了')
  close()
  assert.equal(ws.didClose, true)
  assert.equal(ws.onmessage, null)
})

test('Abort closes an established socket and discards a late resolver result', async () => {
  const h = socketHarness(), controller = new AbortController()
  openDanmaku('https://www.qie.tv/123', { ...h.options, signal: controller.signal })
  await flush(); controller.abort()
  assert.equal(h.instances[0].didClose, true)
  let resolve
  const pending = new Promise(done => { resolve = done })
  const stop = openDanmaku('https://www.qie.tv/123', { ...h.options, resolveConnection: () => pending })
  stop(); resolve(await h.options.resolveConnection()); await flush()
  assert.equal(h.instances.length, 1)
})

test('Repeated network or authentication failures reach terminal error and do not retry forever', async () => {
  const h = socketHarness()
  const close = openDanmaku('https://www.qie.tv/123', { ...h.options, retryDelays: [5] })
  await flush(); h.instances[0].open(); h.instances[0].message(frame(8, { status: 4001 }))
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(h.instances.length, 2)
  h.instances[1].open(); h.instances[1].message(frame(8, { status: 4001 }))
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(h.instances.length, 2)
  assert.equal(h.events.at(-1).state, 'error')
  close()
})

test('Unsupported sources do not create a network connection', () => {
  const h = socketHarness()
  const close = openDanmaku('https://example.com/video.m3u8', h.options)
  assert.equal(h.events[0].state, 'unsupported')
  assert.equal(h.instances.length, 0)
  close()
})

test('SSE uses data events and survives normal request completion until the response closes', () => {
  const req = new EventEmitter(); req.url = '/f1/danmaku?url=https%3A%2F%2Fexample.com%2Flive.m3u8'
  const res = new EventEmitter(); res.writableLength = 0; res.output = ''
  res.writeHead = (code, headers) => { assert.equal(code, 200); assert.equal(headers['Content-Type'], 'text/event-stream; charset=utf-8') }
  res.write = chunk => { res.output += chunk }
  handleDanmakuRequest(req, res)
  assert.match(res.output, /^data: \{"type":"status","state":"unsupported"/)
  assert.equal(req.listenerCount('close'), 0)
  assert.equal(res.listenerCount('close'), 1)
  res.emit('close')
})
