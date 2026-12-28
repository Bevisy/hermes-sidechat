// Check the evidence bundled with a candidate, independently of the live runs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { cases, activeCase, activeQuality, refreshCase, checkNotice, questions, score, echoValue } from './real.mjs'
import { checkParallel } from './parallel.mjs'
import { checkSteer } from './timeline.mjs'

const file = name => readFileSync(new URL('../' + name, import.meta.url))
const digest = createHash('sha256').update(file('desktop/plugin.js')).digest('hex')
// Historical model comparisons preceded the tab-specific message list key.
const beforeRenderFix = '9551b3b924a018424b6ca6f0157f6e01f9ff108c424c7d90e8dcc7d370799654'
let source, model
function load(name, mode = name) {
  const r = JSON.parse(file('docs/eval/' + name + '.json'))
  source ??= r.source
  assert.equal(r.source, source, name)
  const historical = ['active', 'active-control', 'real', 'control', 'refresh'].includes(mode) ||
    ['parallel-initial', 'parallel-partial'].includes(name)
  assert.equal(r.plugin, historical ? beforeRenderFix : digest, name)
  assert.equal(r.scenario, '--' + mode, name)
  assert.ok(r.events.length > 0 && r.events.every((e, i, a) => !i || e.ms >= a[i - 1].ms), name)
  return r
}

const reports = readdirSync(new URL('../docs/eval/real/', import.meta.url)).filter(n => n.endsWith('.json'))
let failures = 0
// Only the release subset is bundled. Keep extended matrix results auditable too.
assert.ok(reports.includes('real-revert.json'))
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
const parallelReports = runs('parallel')
for (const name of parallelReports) {
  const parallel = load(name, 'parallel')
  assert.ok(parallel.model)
  if (name === 'parallel') assert.deepEqual(parallel.reviewReplies, [true, true])
  checkParallel(parallel)
  console.log(name, parallel.model, parallel.final, 'both amendments applied')
}
if (readdirSync(new URL('../docs/eval/', import.meta.url)).includes('parallel-partial.json')) {
  const partial = load('parallel-partial', 'parallel')
  assert.equal(partial.model, model)
  checkSteer(partial, 2)
  assert.deepEqual(partial.checks.map(c => [c.receipt, c.reached]), [[false, false], [true, true]])
  assert.ok(partial.private && partial.isolated && partial.overlap && partial.draftPreserved)
  assert.equal(echoValue(partial.command), partial.stdout)
  assert.equal(partial.stdout, partial.final)
  assert.equal(partial.final, 'MESA-21-29')
  parallelReports.push('parallel-partial')
  failures++
  console.warn('parallel-partial', partial.final, 'one missing amendment')
}
const refreshReports = runs('refresh')
for (const name of refreshReports) {
  const fresh = load(name, 'refresh')
  assert.equal(fresh.model, model)
  assert.equal(fresh.task, refreshCase.main)
  assert.equal(fresh.final, fresh.stdout)
  assert.equal(fresh.final, echoValue(fresh.command))
  assert.equal(fresh.mainFormat, /^NOVA-[A-Z]{4}[0-9]{3}$/.test(fresh.final))
  assert.ok(fresh.refreshVerified)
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
    assert.ok(r.isolatedReplies)
    const [wide, narrow] = r.layouts
    assert.deepEqual(wide[0], wide[1])
    assert.equal(narrow[0].bottom, narrow[1].bottom)
  }
  if (mode === 'lifecycle') assert.ok(r.archiveActions && r.selection && r.slash)
  if (mode === 'lost') assert.ok(r.dropped && r.lockRestored)
  else if (!stopped) assert.ok(r.draftPreserved)
  console.log(mode, 'ok')
}
console.log('Hermes', source, 'prior model', model, 'plugin', digest)

console.log(reports.length + 2 + parallelReports.length + refreshReports.length, 'model runs including active pair, parallel and refresh,', failures, 'failed')
if (failures && !process.argv.includes('--audit')) process.exitCode = 1
