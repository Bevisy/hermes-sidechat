// Check a local set of reports independently of the live runs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { cases, activeCase, activeQuality, refreshCase, checkNotice, questions, score, echoValue, auditOK, checkGap } from './real.mjs'
import { checkRouting } from './routing.mjs'
import { checkParallel } from './parallel.mjs'
import { logicalReads } from './attempt.mjs'
import { summarize, checkRounds } from './stability.mjs'
import { checkSteer } from './timeline.mjs'

const file = name => readFileSync(new URL('../' + name, import.meta.url))
const digest = createHash('sha256').update(file('desktop/plugin.js')).digest('hex')
const root = resolve(process.env.SIDECHAT_REPORTS || resolve(import.meta.dirname, 'out/reports'))
if (!existsSync(resolve(root, 'real'))) {
  console.error('Missing local reports. Set SIDECHAT_REPORTS to a prepared report directory. See eval/README.md.')
  process.exit(2)
}
const report = name => JSON.parse(readFileSync(resolve(root, name + '.json'), 'utf8'))
let source, model
function load(name, mode = name) {
  const r = report(name)
  source ??= r.source
  assert.equal(r.source, source, name)
  assert.equal(r.plugin, digest, name)
  assert.equal(r.gatewayPlugin, createHash('sha256').update(file('__init__.py')).digest('hex'), name)
  assert.equal(r.scenario, '--' + mode, name)
  assert.ok(r.events.length > 0 && r.events.every((e, i, a) => !i || e.ms >= a[i - 1].ms), name)
  return r
}

const reports = readdirSync(resolve(root, 'real')).filter(n => n.endsWith('.json'))
let failures = 0
// Only the release subset is bundled. Keep extended matrix results auditable too.
const independentModel = 'selfhost/DeepSeek-V4.1-Flash'
for (const name of ['real-revert','real-tie','real-partial','real-revert-deepseek','real-partial-deepseek'])
  assert.ok(reports.includes(name + '.json'), name)
for (const [id, c] of Object.entries(cases)) {
  if (!reports.some(n => n.endsWith('-' + id + '.json'))) continue
  for (const control of (c.counterexample ? [false] : [true, false])) {
    const mode = control ? 'control' : 'real'
    const prefix = mode + '-' + id
    const names = reports.filter(n => n === prefix + '.json' || n.startsWith(prefix + '-'))
    assert.ok(names.length, 'missing ' + prefix)
    for (const name of names) {
      const r = load('real/' + name.slice(0, -5), mode)
      model ??= r.model
      assert.equal(r.model, name.endsWith('-deepseek.json') ? independentModel : model)
      assert.equal(r.route, r.model)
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
      assert.equal(r.adopted, adopted)
      assert.deepEqual(r.quality, quality)
      if (!control && ['partial','revert'].includes(id)) {
        const target = c.counterexample ?? expected
        assert.equal(r.sameResultTagged, true, name)
        assert.deepEqual(r.evidence, { evidence: 'matched', reply: target })
        assert.equal(r.final, target)
        assert.equal(r.stdout, target)
        assert.equal(echoValue(r.command), target)
        assert.ok(auditOK(r.assessment, target))
      }
      const gaps = Object.keys(quality ?? {}).filter(k => !quality[k])
      if (adopted === Boolean(c.counterexample)) gaps.push(control ? 'baseline' : 'adoption')
      assert.equal(r.passed, !gaps.length, name)
      failures += Number(gaps.length > 0)
      console.log(name, r.stdout, gaps.join(', ') || 'ok')
    }
  }
}
const gap = load('active-gap')
assert.equal(gap.model, model)
checkGap(gap)
console.log('active-gap', gap.final, 'blocked stale delivery')
const activity = ['active-control', 'active', 'active-label',
  ...['active-race','active-schema','active-recovery','active-broken','active-ignore','active-discuss','active-unknown'].flatMap(mode => [mode, mode + '-deepseek'])
]
for (const mode of activity) {
  const control = mode === 'active-control'
  const broken = mode.startsWith('active-broken')
  const recovery = broken || mode.startsWith('active-recovery')
  const schema = mode.startsWith('active-schema')
  const race = schema || recovery || mode === 'active-label' || mode.startsWith('active-race')
  const ignore = mode.startsWith('active-ignore')
  const unknown = mode.startsWith('active-unknown')
  const discuss = mode.startsWith('active-discuss')
  const c = activeCase(control, unknown)
  if (race) c.questions[2] = 'What count is visible right now? No changes yet.'
  const r = load(mode, mode.replace(/-deepseek$/, ''))
  assert.equal(r.model, mode.endsWith('-deepseek') ? independentModel : model)
  assert.equal(r.model, r.route)
  assert.equal(r.task, c.main)
  assert.deepEqual(r.discussion.map(d => d.question), c.questions)
  assert.equal(r.archiveIsolated, true)
  assert.equal(r.reads.length, 4)
  assert.deepEqual(r.composers[0], r.composers[1])
  for (const [i, reads] of r.reads.entries()) {
    const retries = reads.filter(e => e.retry)
    assert.deepEqual(retries.map(e => e.retry), schema && i === 1 ? ['schema'] : [])
    if (schema && i === 1) {
      assert.equal(reads[1].retry, 'schema')
      assert.doesNotMatch(JSON.stringify(r), /REJECTED_SCHEMA_72/)
    }
    assert.deepEqual(logicalReads(reads), [
      'session.history', 'llm.oneshot', ...(i === 3 && !control ? ['llm.oneshot'] : ['session.history']),
      ...(i === 2 && discuss ? ['llm.oneshot', 'session.history'] : []),
      ...(i === 3 && race ? ['session.history', 'llm.oneshot', 'llm.oneshot'] : []),
      ...(i === 3 && recovery ? ['llm.oneshot'] : [])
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
  const expected = unknown ? 'RIVER-DONE' : control || ignore ? c.baseline : c.expected
  if (discuss) {
    assert.equal(r.discarded.length, 1)
    assert.match(r.discarded[0], /36/)
    assert.doesNotMatch(r.discarded[0], /52/)
  }
  assert.equal(r.expected, control ? c.baseline : c.expected)
  if (mode === 'active-label') {
    assert.match(r.labelAudit.question, /heading Result token followed by a colon/)
    assert.ok([1, 2].includes(r.labelAudit.attempts))
    assert.equal(r.labelAudit.replies.length, r.labelAudit.attempts)
    assert.ok(r.labelAudit.replies.every(row => row.same && row.gatewayChars > 0))
    assert.doesNotMatch(r.assessment, /Result token:/i)
  }
  if (recovery) {
    assert.deepEqual(r.recoveries, [broken ? 'brokenRecount' : 'emptyRecount','protectedAudit'])
    assert.equal(r.replies.length, 10)
    assert.deepEqual(r.replies.flatMap((row,i) => row.same ? [] : [i]), [5,8])
    assert.equal(r.replies[5].gatewayChars, broken ? '{"action":"steer","text":"BAD_RIVER "unescaped" proposal"}'.length : 0)
    assert.doesNotMatch(JSON.stringify(r), /BAD_RIVER|REDACTED-999/)
    if (broken) assert.equal(r.replies[5].shape, 'syntax')
    assert.equal(r.replies[8].shape, 'pair')
    assert.ok(r.replies[8].gatewayChars > 0)
    for (const row of r.replies.filter(row => row.same))
      assert.ok(row.providerChars >= row.gatewayChars && row.gatewayChars > 0 && !row.code)
  }
  if (race) {
    assert.equal(r.discarded.length, 2)
    for (const snapshot of [...r.discarded, r.snapshots[2]]) {
      assert.match(snapshot, /36/)
      assert.doesNotMatch(snapshot, /52/)
    }
  }
  if (!control) {
    assert.equal(r.sameResultTagged, true, mode)
    assert.deepEqual(r.evidence, { evidence: 'matched', reply: expected })
    assert.ok(auditOK(r.assessment, expected))
  }
  assert.equal(echoValue(r.command), expected)
  assert.equal(r.stdout, expected)
  assert.equal(r.final, expected)
  const quality = activeQuality(r.snapshots, r.discussion, r.draft, control, race)
  assert.equal(r.adopted, !ignore && !unknown)
  assert.equal(r.executed, !ignore && !unknown)
  assert.ok(r.draftPreserved && r.passed && Object.values(quality).every(Boolean))
  console.log(mode, r.model, expected, 'live rereads and outcome ok')
}
function runs(mode) {
  const files = readdirSync(root)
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
  assert.deepEqual(fresh.reads.map(rows => rows.map(e => e.event)), [
    ['session.history','llm.oneshot','session.history'],
    ['session.history','llm.oneshot']
  ])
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
    assert.ok(r.isolatedReplies && r.modelFollow && r.focusToggle)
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
const batch = report('stability')
assert.equal(batch.attempts[0].plugin, digest)
assert.deepEqual(summarize(batch.attempts), batch.totals)
checkRounds(batch.attempts, [model, independentModel])
const ids = new Set(batch.attempts.map(a => a.id))
for (const path of process.argv.slice(2).filter(arg => arg !== '--audit')) {
  const history = JSON.parse(readFileSync(path, 'utf8'))
  assert.deepEqual(summarize(history.attempts), history.totals)
  for (const a of history.attempts) {
    assert.equal(a.plugin, digest)
    assert.ok(!ids.has(a.id), 'attempt counted twice')
    ids.add(a.id)
  }
}
console.log('Fixed stability rounds', batch.totals)
console.log('Hermes', source, 'model', model, 'plugin', digest)

const liveRuns = reports.length + activity.length + 2 + parallelReports.length + routingReports.length + refreshReports.length
console.log(liveRuns, 'live model reports plus one model-switch probe,', failures, 'failed')
if (failures && !process.argv.includes('--audit')) process.exitCode = 1
