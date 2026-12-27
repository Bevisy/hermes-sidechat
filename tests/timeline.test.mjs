import test from 'node:test'
import assert from 'node:assert/strict'
import { checkSteer } from '../eval/timeline.mjs'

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
