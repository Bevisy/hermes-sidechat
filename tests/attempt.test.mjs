import { checkRounds, summarize } from '../eval/stability.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { checkMainProcedure, issue, logicalReads, outcome, retryFor, toolRequest, validateReplacement } from '../eval/attempt.mjs'
import { echoValue } from '../eval/real.mjs'

const command = (command, name = 'terminal') => ({function:{name, arguments:JSON.stringify({command})}})
const sleep = command('sleep 4')
test('tool rejection identifies stage, count and category without copying untrusted arguments', () => {
  assert.equal(toolRequest([sleep], 'main', 0, echoValue), 'sleep 4')
  assert.equal(toolRequest([command('echo RIVER-41')], 'main', 1, echoValue), 'echo RIVER-41')
  for (const [calls, kind, index, reason] of [
    [[sleep,sleep], 'main',0,'multiple-tools'],
    [[command('find PRIVATE')], 'main',0,'wrong-command'],
    [[command('echo PRIVATE')], 'main',0,'wrong-command'],
    [[command('PRIVATE', 'PRIVATE')], 'main',0,'wrong-tool'],
    [[sleep], 'main',2,'extra-tool-step'],
    [[sleep], 'side',0,'side-tool'],
    [[{function:{name:'terminal', arguments:'PRIVATE'}}], 'main',0,'invalid-arguments'],
    [[command('echo OK && echo PRIVATE')], 'main',1,'wrong-command']
  ]) assert.throws(() => toolRequest(calls,kind,index,echoValue), e => {
    const d = e.diagnostic
    assert.equal(d.owner, 'model')
    assert.equal(d.reason, reason)
    assert.equal(d.mainStep, index + 1)
    assert.equal(d.count, calls.length)
    if (reason === 'wrong-command') assert.equal(d.problem, index ? 'shell-expression' : 'order')
    assert.doesNotMatch(JSON.stringify(d), /PRIVATE/)
    return true
  })
})

test('a retry needs an identical input, a rejected response and a valid replacement of the permitted kind', () => {
  const input = JSON.stringify({question:'latest?', main:36})
  const row = {kind:'side', messages:[{content:input}], reply:{shape:'schema', same:true},
    content:'{"action":"discuss","text":"PRIVATE","extra":1}'}
  const retry = retryFor([row], 'side', input)
  assert.equal(retry.reason, 'schema')
  assert.doesNotMatch(JSON.stringify(retry), /PRIVATE/)
  assert.equal(retryFor([row], 'side', input.replace('36','52')), undefined)
  assert.equal(retryFor([row], 'main', input), undefined)
  const replacement = {...row, retry, reply:{shape:'pair', same:true}, content:'{"action":"discuss","text":"36"}'}
  validateReplacement(replacement)
  assert.throws(() => validateReplacement({...replacement, content:'{"action":"steer","text":"36"}'}))
  assert.throws(() => validateReplacement({...replacement, reply:{same:false}}))
  assert.throws(() => retryFor([replacement], 'side', input), /retry-budget/)
  assert.throws(() => retryFor([{...replacement,retry:null}], 'side', input), /unexpected-repeat/)
  assert.throws(() => retryFor([{...row,content:row.content.replace('discuss','steer')}], 'side', input))
  assert.throws(() => retryFor([{...row,reply:{same:false}}], 'side', input))
  const read = {event:'llm.oneshot',retry:'schema'}
  assert.deepEqual(logicalReads([read,{event:'llm.oneshot'}]), ['llm.oneshot'])
  assert.throws(() => logicalReads([read, read]))
  assert.throws(() => logicalReads([read, {event:'session.history'}]))
})

test('first-pass, recovered and artificial controls never absorb a failure', () => {
  const retries = [{reason:'schema'}]
  assert.equal(outcome({retries:[]}).reason,'first-pass')
  assert.equal(outcome({retries}).reason,'recovered')
  assert.equal(outcome({retries,injected:true}).reason,'injected-pass')
  for (const owner of ['model','hermes','plugin','provider'])
    assert.equal(outcome({retries, injected:true, failure:issue(owner, 'failed')}).owner,owner)
  assert.equal(outcome({retries, failure:Error()}).owner,'unresolved')
  assert.equal(outcome({retries,trace:{faults:['wrong target']}}).owner,'plugin')
  assert.equal(outcome({retries,trace:{faults:['invalid receipt']}}).owner,'hermes')
})

test('a generic one-shot error is insufficient evidence for a timeout recovery', () => {
  const input = '{"question":"still running?"}'
  const row = {kind:'draft', messages:[{content:input}], reply:{code:5030,same:false}}
  assert.throws(() => retryFor([row],'draft',input), /unverified-repeat/)
  row.reply.transient = 'timeout'
  const retry = retryFor([row],'draft',input)
  assert.deepEqual(outcome({retries:[retry]}), {owner:'hermes',reason:'recovered'})
  assert.throws(() => retryFor([{...row, retry}], 'draft',input), /retry-budget/)
})

test('the fixed three rounds cannot hide a failed attempt or count injected responses as natural recoveries', () => {
  const rows = [1,2,3].flatMap(round => [
    ['active-discuss','','RIVER-41'], ['real','partial','PINE-40'],
    ['active-race','','RIVER-41'], ['parallel','normal','MESA-17-29']
  ].map(([scenario,variant,final]) => {
    const steers = scenario === 'parallel' ? 2 : 1
    return {round, scenario, variant, final, model:'test', id:round+scenario, steers, receipts:steers,
      injected:false, reason:'first-pass', retries:[],plugin:'a'}
  }))
  checkRounds(rows,['test'])
  assert.throws(() => checkRounds(rows.slice(1),['test']))
  assert.throws(() => summarize([...rows,rows[0]]))
  const recovered = {...rows[0], reason:'recovered', retries:[{reason:'schema'}]}
  const injected = {...recovered,id:'extra',injected:true,reason:'injected-pass'}
  const failure = {...rows[1],owner:'model',reason:'extra-tool-step'}
  assert.deepEqual(summarize([recovered,injected,failure,rows[2]]),
    {first:1,recovered:1,injected:1,failures:{model:1}})
  assert.throws(() => checkRounds([recovered,failure,...rows.slice(2)],['test']))
  assert.throws(() => checkRounds([injected,...rows.slice(1)],['test']))
  assert.throws(() => checkRounds([{...recovered,steers:2},...rows.slice(1)],['test']))
})

test('an early final reply requires actual steer input before attributing a missed tool to main', () => {
  const ack = [{event:'session.steer.ack',status:'queued'}]
  const next = {kind:'main',finish:'stop',messages:[]}
  const rows = [{kind:'main',command:'sleep 4'}, next]
  assert.throws(() => checkMainProcedure(rows,ack), /receipt-input-mismatch/)
  next.messages.push({role:'user',content:'[Side Chat] change'})
  assert.throws(() => checkMainProcedure(rows,ack), e => e.diagnostic.owner === 'model' && e.diagnostic.count === 0)
  next.command = 'echo PINE-40'
  checkMainProcedure(rows,ack)
})

test('failure after a recovery attempt still counts against the observed boundary', () => {
  const failure = Error('Side Chat inference failed: rpcError')
  const classify = last => outcome({failure, injected:true, retries:[], trace:{faults:[],state:{replies:[last]}}})
  assert.deepEqual(classify({code:5030,transient:'timeout'}), {
    owner:'hermes',reason:'rpc-response',code:5030,transient:'timeout'
  })
  assert.equal(classify({same:true,shape:'schema'}).owner,'model')
  assert.equal(classify({same:false,providerChars:23}).owner,'unresolved')
})
