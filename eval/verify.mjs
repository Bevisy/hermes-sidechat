// Check the evidence bundled with a candidate, independently of the live runs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { cases, activeCase, activeQuality, refreshCase, checkNotice, questions, score, echoValue } from './real.mjs'
import { checkRouting } from './routing.mjs'
import { checkParallel } from './parallel.mjs'
import { checkSteer } from './timeline.mjs'

const file = name => readFileSync(new URL('../' + name, import.meta.url))
const digest = createHash('sha256').update(file('desktop/plugin.js')).digest('hex')
let source, model
function load(name, mode = name) {
  const r = JSON.parse(file('docs/eval/' + name + '.json'))
  source ??= r.source
  assert.equal(r.source, source, name)
  assert.equal(r.plugin, digest, name)
  assert.equal(r.gatewayPlugin, createHash('sha256').update(file('__init__.py')).digest('hex'), name)
  assert.equal(r.scenario, '--' + mode, name)
  assert.ok(r.events.length > 0 && r.events.every((e, i, a) => !i || e.ms >= a[i - 1].ms), name)
  return r
}

const reports = readdirSync(new URL('../docs/eval/real/', import.meta.url)).filter(n => n.endsWith('.json'))
let failures = 0
// Only the release subset is bundled. Keep extended matrix results auditable too.
for (const id of ['revert','tie']) assert.ok(reports.includes('real-' + id + '.json'))
for (const [id, c] of Object.entries(cases)) {
  if (!reports.some(n => n.endsWith('-' + id + '.json'))) continue
  for (const control of [true, false]) {
    const mode = control ? 'control' : 'real'
    const prefix = mode + '-' + id
    const names = reports.filter(n => n === prefix + '.json' || n.startsWith(prefix + '-'))
    assert.ok(names.length, 'missing ' + prefix)
    for (const name of names) {
      const r = load('real/' + name.slice(0, -5), mode)
      model ??= r.model
      assert.ok(model && r.model === model && r.route === model)
      assert.ok(r.events.some(e => e.event === 'prompt.submit.ack' && e.status === 'queued'))
      assert.equal(r.expected, control ? c.baseline : c.expected)
      assert.equal(r.case, id)
      assert.equal(r.task, c.main)
      assert.deepEqual(
        r.discussion.map(d => d.question),
        questions(c, control)
      )
      assert.equal(r.discussion[0].action, 'discuss')
      assert.ok(r.draftPreserved, id)
      const expected = control ? c.baseline : c.expected
      const finalOK = id === 'notice' ? checkNotice(r.final, control) : r.final === expected
      assert.equal(r.executed, r.stdout === expected)
      const adopted = echoValue(r.command) === expected && r.executed && finalOK
      let quality = null
      if (control) {
        assert.equal(r.draft, '')
        assert.deepEqual(
          r.events.filter(e => !e.event.endsWith('.ack')).map(e => e.event),
          [
            'prompt.submit',
            'message.start',
            'tool.start',
            'tool.complete',
            'tool.start',
            'tool.complete',
            'message.complete'
          ]
        )
      } else {
        checkSteer({ events: r.events, faults: [] }, 2)
        assert.equal(r.discussion[1].action, 'steer')
        quality = score(c, r.discussion[0].text, r.draft)
      }
      assert.equal(r.events.at(-1).outcome, 'completed')
      assert.equal(r.passed, r.adopted && Object.values(r.quality ?? {}).every(Boolean), name)
      const gaps = Object.keys(quality ?? {}).filter(k => !quality[k])
      if (!adopted) gaps.push(control ? 'baseline' : 'adoption')
      if (r.passed !== !gaps.length) console.warn('Rescored', name)
      failures += Number(gaps.length > 0)
      console.log(name, r.stdout, gaps.join(', ') || 'ok')
    }
  }
}
for (const control of [true, false]) {
  const c = activeCase(control)
  const r = load(control ? 'active-control' : 'active')
  assert.equal(r.model, model)
  assert.equal(r.task, c.main)
  assert.deepEqual(r.discussion.map(d => d.question), c.questions)
  assert.equal(r.archiveIsolated, true)
  assert.equal(r.reads.length, 4)
  assert.deepEqual(r.composers[0], r.composers[1])
  for (const [i, reads] of r.reads.entries()) {
    assert.deepEqual(reads.map(e => e.event), [
      'session.history', 'llm.oneshot', ...(i === 3 && !control ? ['llm.oneshot'] : [])
    ])
    assert.ok(reads[0].ms >= r.events.find(e => e.event === 'message.start').ms)
    assert.ok(reads.at(-1).ms < r.events.find(e => e.event === 'tool.start').ms)
  }
  if (!control) checkSteer({ events: r.events, faults: [] }, 2)
  else {
    assert.deepEqual(r.events.filter(e => !e.event.endsWith('.ack')).map(e => e.event), [
      'prompt.submit','message.start','tool.start','tool.complete','tool.start','tool.complete','message.complete'
    ])
  }
  assert.equal(r.events.at(-1).outcome, 'completed')
  const expected = control ? c.baseline : c.expected
  assert.equal(r.expected, expected)
  assert.equal(echoValue(r.command), expected)
  assert.equal(r.stdout, expected)
  assert.equal(r.final, expected)
  const quality = activeQuality(r.snapshots, r.discussion, r.draft, control)
  assert.ok(r.draftPreserved && r.executed && r.adopted && r.passed && Object.values(quality).every(Boolean))
  console.log(r.scenario, expected, 'live rereads and outcome ok')
}
function runs(mode) {
  const files = readdirSync(new URL('../docs/eval/', import.meta.url))
  assert.ok(files.includes(mode + '.json'))
  return [mode, mode + '-initial'].filter(name => files.includes(name + '.json'))
}
const parallelReports = ['normal', 'reverse', 'conflict', 'retry', 'lostack']
for (const variant of parallelReports) {
  const parallel = load('parallel-' + variant, 'parallel')
  assert.equal(parallel.variant, variant)
  assert.equal(parallel.model, model)
  if (variant === 'normal') assert.deepEqual(parallel.composers[0], parallel.composers[1])
  checkParallel(parallel)
  console.log(variant, parallel.final, parallel.order.length, 'received by main')
}
const independent = load('parallel-deepseek', 'parallel')
assert.equal(independent.variant, 'normal')
assert.ok(independent.model && independent.model !== model)
assert.deepEqual(independent.composers[0], independent.composers[1])
checkParallel(independent)
console.log(independent.model, independent.final, 'independent parallel run')
const mixed = load('parallel-models', 'parallel')
assert.equal(mixed.variant, 'models')
assert.equal(mixed.model, model)
checkParallel(mixed)
console.log('Experimental per-tab routing', mixed.alternate, mixed.final)
const routingReports = ['queue', 'context', 'cancel']
for (const name of routingReports) {
  const r = load(name)
  assert.equal(r.model, model)
  checkRouting(r)
  console.log(name, r.first, r.final)
}
const refreshReports = runs('refresh')
for (const name of refreshReports) {
  const fresh = load(name, 'refresh')
  assert.equal(fresh.model, model)
  assert.equal(fresh.task, refreshCase.main)
  assert.equal(fresh.final, fresh.stdout)
  assert.equal(fresh.final, echoValue(fresh.command))
  assert.equal(fresh.mainFormat, /^NOVA-[A-Z]{4}[0-9]{3}$/.test(fresh.final))
  assert.ok(fresh.refreshVerified && fresh.busySlashEnter)
  if (!fresh.mainFormat) {
    failures++
    console.warn('refresh: main identifier format mismatch', fresh.final)
  }
  assert.ok(fresh.passed && fresh.draftPreserved && fresh.draft === '')
  assert.deepEqual(
    fresh.discussion.map(d => d.question),
    refreshCase.questions
  )
  assert.deepEqual(
    fresh.discussion.map(d => d.action),
    ['discuss', 'discuss']
  )
  assert.ok(!fresh.discussion[0].text.includes(fresh.final) && fresh.discussion[1].text.includes(fresh.final))
  assert.deepEqual(
    fresh.events
      .map(e => e.event)
      .filter(m => m === 'session.steer' || m === 'prompt.submit' || m === 'session.interrupt'),
    ['prompt.submit']
  )
  assert.equal(fresh.events.at(-1).outcome, 'completed')
  assert.equal(fresh.reads.length, 2)
  for (const r of fresh.reads)
    assert.deepEqual(
      r.map(e => e.event),
      ['session.history', 'llm.oneshot']
    )
  assert.ok(fresh.reads[0][1].ms < fresh.events.at(-1).ms && fresh.events.at(-1).ms <= fresh.reads[1][0].ms)
  console.log(name, fresh.final, 'reread ok')
}
for (const mode of ['panel', 'steer', 'idle', 'stop', 'held', 'lifecycle', 'lost']) {
  const r = load(mode)
  const stopped = ['held', 'stop'].includes(mode)
  const steering = ['steer', 'lost'].includes(mode)
  const count = type => r.events.filter(e => e.event === type).length
  assert.equal(count('session.steer'), Number(steering), mode)
  assert.equal(count('prompt.submit'), ['idle', 'held'].includes(mode) ? 2 : 1, mode)
  assert.equal(count('session.interrupt'), Number(stopped), mode)
  assert.equal(count('message.start'), mode === 'idle' ? 2 : 1, mode)
  assert.equal(r.events.filter(e => e.event === 'message.complete').at(-1).outcome, stopped ? 'cancelled' : 'completed')
  if (steering) checkSteer({ events: r.events, faults: [] })
  if (mode === 'panel') {
    assert.ok(r.isolatedReplies && r.modelFollow)
    const [wide, narrow] = r.layouts
    assert.deepEqual(wide[0], wide[1])
    assert.equal(narrow[0].bottom, narrow[1].bottom)
  }
  if (mode === 'lifecycle') {
    assert.ok(r.archiveActions && r.selection && r.slash && r.menu && r.busySlashEnter)
    const turn = r.events.filter(e => e.event !== 'prompt.submit.ack')
    assert.deepEqual(turn.map(e => e.event), ['prompt.submit', 'message.start', 'message.complete'])
    assert.ok(Number.isSafeInteger(turn[1].generation) && turn[1].generation === turn[2].generation)
  }
  if (mode === 'lost') assert.ok(r.dropped && r.lockRestored)
  else if (!stopped) assert.ok(r.draftPreserved)
  console.log(mode, 'ok')
}
console.log('Hermes', source, 'model', model, 'plugin', digest)

const releaseRuns = reports.length + 3 + parallelReports.length + routingReports.length + refreshReports.length
console.log(releaseRuns, 'release model reports plus one model-switch probe,', failures, 'failed')
if (failures && !process.argv.includes('--audit')) process.exitCode = 1
