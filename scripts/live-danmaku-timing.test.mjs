import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const compiled = await build({ entryPoints: ['src/lib/live-danmaku-timeline.ts'], bundle: true, write: false, format: 'esm', platform: 'node' })
const { DanmakuTimeline } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'))
const message = (id, timestamp) => ({ id, timestamp, text: '最后一圈', user: '车迷', color: '#ffffff' })

test('late network delivery within the live window is displayed once', () => {
  const timeline = new DanmakuTimeline()
  timeline.advance(10000)
  timeline.push(message('late', 9500), 10500)
  assert.deepEqual(timeline.advance(11000).map(m => m.id), ['late'])
  assert.deepEqual(timeline.advance(12000), [])
})

test('small live clock jitter does not replay recently displayed comments', () => {
  const timeline = new DanmakuTimeline()
  timeline.push(message('one', 9900), 10000)
  assert.equal(timeline.advance(10000).length, 1)
  assert.deepEqual(timeline.advance(9800), [])
  assert.deepEqual(timeline.advance(10100), [])
})

test('pausing retains late arrivals and large seeks skip stale comments without flooding', () => {
  const timeline = new DanmakuTimeline()
  timeline.advance(10000)
  timeline.push(message('queued', 11000), 12000)
  assert.deepEqual(timeline.advance(13000, true), [])
  assert.equal(timeline.advance(12000)[0].id, 'queued')
  for (let i = 0; i < 100; i++) timeline.push(message(String(i), 50000 + i), 50100)
  assert.equal(timeline.advance(51000).length, 8)
  assert.deepEqual(timeline.advance(51500), [])
  assert.equal(timeline.advance(11500)[0].id, 'queued')
})
