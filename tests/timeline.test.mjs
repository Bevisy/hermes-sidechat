import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { checkSteer, record } from '../eval/timeline.mjs'

function trace() {
  const events = [
    'prompt.submit',
    'message.start',
    'tool.start',
    'session.steer',
    'session.steer.ack',
    'tool.complete',
    'message.complete'
  ].map(event => ({ event, generation: 1 }))
  events[4].status = 'queued'
  events.at(-1).outcome = 'completed'
  return { events, faults: [] }
}

test('steer is accepted mid-tool inside one completed turn', () => checkSteer(trace()))
for (const [name, change] of Object.entries({
  duplicate: t => t.events.splice(3, 0, t.events[3]),
  'wrong route': t => t.faults.push('wrong target'),
  'new turn': t => t.events.at(-1).generation++,
  'after tool': t => t.events.splice(5, 1),
  'no receipt': t => t.events.splice(4, 1),
  cancelled: t => (t.events.at(-1).outcome = 'cancelled'),
  refused: t => (t.events[4].status = 'rejected')
}))
  test('rejects ' + name, () => {
    const t = trace()
    change(t)
    assert.throws(() => checkSteer(t), assert.AssertionError)
  })

test('response diagnostics distinguish a rejected answer from an empty Gateway result without logging content', () => {
  const page = new EventEmitter()
  const socket = Object.assign(new EventEmitter(), { url: () => 'http://localhost/api/ws' })
  const input = 'synthetic question'
  const content = 'synthetic response'
  const { state } = record(page, [{ messages: [{ content: input }], content, finish: 'stop' }])
  page.emit('websocket', socket)
  const frame = (event, body) => socket.emit(event, { payload: JSON.stringify(body) })
  for (const id of [1, 2, 3]) frame('framesent', { id, method: 'llm.oneshot', params: { input } })
  frame('framereceived', { id: 2, result: { text: content } })
  frame('framereceived', { id: 1, result: { text: '' } })
  frame('framereceived', { id: 3, error: { code: 5030, message: content } })
  assert.deepEqual(state.replies.map(r => [r.same, r.gatewayChars, r.code]), [
    [true, content.length, undefined], [false, 0, undefined], [false, undefined, 5030]
  ])
  for (const [id, text] of [
    [4, '{"action":"steer","text":"synthetic"'],
    [5, '{"action":"steer","text":"synthetic","extra":true}'],
    [6, '{"action":"steer","text":"synthetic"}']
  ]) {
    frame('framesent', { id, method:'llm.oneshot', params:{input} })
    frame('framereceived', { id, result:{text} })
  }
  assert.deepEqual(state.replies.slice(-3).map(r => r.shape), ['syntax', 'schema', 'pair'])
  assert.doesNotMatch(JSON.stringify(state.replies), /synthetic/)
})

test('generic Gateway failures keep their code and only known transient categories', () => {
  const page = new EventEmitter()
  const socket = Object.assign(new EventEmitter(), { url: () => 'http://localhost/api/ws' })
  const {state} = record(page)
  page.emit('websocket',socket)
  for (const [id,message] of ['timeout xyz','oneshot_busy xyz','other xyz'].entries()) {
    const input = 'private'
    socket.emit('framesent',{payload:JSON.stringify({id,method:'llm.oneshot',params:{input}})})
    socket.emit('framereceived',{payload:JSON.stringify({id,error:{code:5030,message}})})
  }
  assert.deepEqual(state.replies.map(r => r.transient),['timeout','busy',undefined])
  assert.doesNotMatch(JSON.stringify(state),/xyz|private/)
})
