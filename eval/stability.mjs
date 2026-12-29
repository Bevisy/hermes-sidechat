import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { checkSteer } from './timeline.mjs'
import { checkParallel } from './parallel.mjs'
import { auditOK, echoValue } from './real.mjs'

const successful = new Set(['first-pass','recovered','injected-pass'])
const targets = new Map([
  ['active-race','RIVER-41'], ['active-discuss','RIVER-41'],
  ['real partial','PINE-40'], ['parallel normal','MESA-17-29']
])

export function summarize(attempts) {
  const ids = new Set()
  const totals = { first:0, recovered:0, injected:0, failures:{} }
  for (const a of attempts) {
    assert.ok(a.id && !ids.has(a.id), 'duplicate attempt')
    ids.add(a.id)
    assert.equal(a.plugin, attempts[0].plugin)
    if (!successful.has(a.reason)) {
      totals.failures[a.owner] = (totals.failures[a.owner] ?? 0) + 1
      continue
    }
    assert.equal(a.injected, a.reason === 'injected-pass')
    if (a.injected) totals.injected++
    else {
      assert.equal(a.retries.length > 0, a.reason === 'recovered')
      if (a.retries.length) totals.recovered++
      else totals.first++
    }
  }
  return totals
}

export function checkRounds(attempts, models) {
  const rows = attempts.filter(a => a.round)
  assert.equal(rows.length, targets.size * 3 * models.length)
  for (const model of models) for (const round of [1,2,3]) for (const [key, target] of targets) {
    const matches = rows.filter(a => a.model === model && a.round === round &&
      [a.scenario, a.variant].filter(Boolean).join(' ') === key)
    assert.equal(matches.length, 1, model + ' ' + round + ' ' + key)
    const [a] = matches
    assert.ok(!a.injected && successful.has(a.reason), a.id)
    assert.equal(a.steers, key === 'parallel normal' ? 2 : 1)
    assert.equal(a.receipts, a.steers)
    assert.equal(a.final, target)
  }
}

// Refuse incomplete output directories. A retry of the whole scenario has its own ID.
function collect(dir) {
  const read = file => JSON.parse(readFileSync(dir + '/' + file, 'utf8'))
  const a = read('attempt.json')
  assert.equal(dir.replace(/\/+$/, '').split('/').at(-1), a.id)
  if (!successful.has(a.reason)) return a
  const r = read('result.json')
  assert.equal(r.plugin, a.plugin)
  assert.equal(r.scenario, '--' + a.scenario)
  assert.equal(r.events.filter(e => e.event === 'session.steer').length, a.steers)
  assert.equal(r.events.filter(e => e.event === 'session.steer.ack').length, a.receipts)
  assert.notEqual(r.passed, false)
  if (a.round || a.scenario === 'active-schema') {
    assert.equal(r.model, a.model)
    assert.equal(r.stdout, r.final)
    assert.equal(echoValue(r.command), r.final)
    if (a.scenario === 'parallel') {
      assert.equal(r.variant, a.variant)
      checkParallel(r)
    }
    else {
      checkSteer({events:r.events, faults:[]}, 2)
      if (a.scenario === 'real') {
        assert.equal(a.variant, r.case)
        assert.equal(!!a.fixedSubtotal, !!r.fixedSubtotal)
      }
      assert.ok(r.passed && r.draftPreserved && r.sameResultTagged && auditOK(r.assessment, r.final))
      if (a.scenario === 'active-schema') {
        assert.equal(r.reads[1][1].retry, 'schema')
        assert.equal(r.final, 'RIVER-41')
      }
    }
    a.final = r.final
  }
  return a
}

if (import.meta.main) {
  const attempts = process.argv.slice(2).map(collect)
  assert.ok(attempts.length, 'pass explicit output directories from this batch')
  const plugin = createHash('sha256').update(readFileSync(new URL('../desktop/plugin.js',import.meta.url))).digest('hex')
  assert.equal(attempts[0].plugin, plugin)
  const totals = summarize(attempts)
  console.log(JSON.stringify({ totals, attempts }, null, 2))
  if (attempts.some(a => a.round)) checkRounds(attempts, [...new Set(attempts.filter(a => a.round).map(a => a.model))])
  if (Object.keys(totals.failures).length) process.exitCode = 1
}
