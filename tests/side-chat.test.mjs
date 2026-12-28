import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

const atom = (value) => ({
  get: () => value,
  set: (v) => {
    value = v
  }
})
const state = {
  busy: atom(true),
  focusedSessionOwner: atom({ connectionId: 'local', profile: 'default' }),
  focusedSessionId: atom('run-A'),
  focusedStoredSessionId: atom('A'),
  connectionId: atom('local'),
  gateway: atom('open')
}
const socket = { socketIdentity: {}, sessionWire: 'canonical' }
const host = { state, getGateway: () => socket }
globalThis.testSDK = {
  host,
  atom,
  computed: (deps, read) => ({ get: () => read(...deps.map((d) => d.get())) })
}
const shims = {
  '@hermes/plugin-sdk':
    'export const {atom, computed, host}=globalThis.testSDK; export const COMPOSER_AREAS={middleware:"middleware",contextMenu:"contextMenu"}; export let Dialog, DialogContent, DialogTitle, DialogDescription, DialogFooter, Button, CopyButton, MessageTextContent, PixelIcon, composerInputBacking, composerSurfaceRing, useActiveComposerClaim, Textarea, KEYBINDS_AREA, PALETTE_AREA, usePluginI18n, useValue',
  react: 'export let createElement, useEffect, useRef, useState'
}
const hooks = registerHooks({
  resolve(name, ctx, next) {
    return Object.hasOwn(shims, name)
      ? { url: 'data:text/javascript,' + encodeURIComponent(shims[name]), shortCircuit: true }
      : next(name, ctx)
  }
})
const {
  default: plugin,
  externalRequest,
  captureProgress,
  createWorkspace,
  visibleRows,
  repeatsStep
} = await import('../desktop/plugin.js')
hooks.deregister()
delete globalThis.testSDK

function setup() {
  const db = new Map()
  state.busy.set(true)
  const turns = atom(
    new Map([
      [
        JSON.stringify(['local', 'default', 'run-A']),
        {
          socket: socket.socketIdentity,
          generation: 7,
          running: true,
          held: false
        }
      ]
    ])
  )
  const ctx = {
    storage: { get: (k, d) => structuredClone(db.get(k) ?? d), set: (k, v) => db.set(k, structuredClone(v)) }
  }
  function open(name, profile = 'default', connectionId = 'local') {
    state.focusedSessionId.set('run-' + name)
    state.focusedStoredSessionId.set(name)
    state.focusedSessionOwner.set({ profile, connectionId })
    state.connectionId.set(connectionId)
    return createWorkspace(ctx, JSON.stringify([connectionId, profile, name, 'run-' + name]), turns).current()
  }
  return { open, a: open('A'), turns, db, ctx }
}
const history = [
  { role: 'user', text: 'OAK', row_id: 1 },
  { role: 'assistant', text: 'visible', reasoning: 'secret' },
  { role: 'system', text: 'system' },
  { role: 'user', text: 'hide', display_kind: 'hidden' },
  { role: 'tool', text: 'tool' },
  { role: 'user', text: 'API_KEY=private' },
  { role: 'assistant', text: '<think>private</think>' }
]

test('history only forwards bounded visible text, no tool or reasoning fields', async () => {
  const { a } = setup()
  assert.equal(visibleRows(history).length, 2)
  let captured
  host.request = async (method, p) => {
    if (method === 'session.history') return { messages: history }
    captured = { method, p }
    return { text: 'ok' }
  }
  a.update({ input: 'what next?' })
  await a.ask()
  assert.equal(captured.method, 'llm.oneshot')
  assert.equal(captured.p.session_id, 'run-A')
  assert.deepEqual(JSON.parse(captured.p.input).main, [
    { role: 'user', text: 'OAK' },
    { role: 'assistant', text: 'visible' }
  ])
})

test('late answer and saved draft follow the route, including profile and connection', async () => {
  const { a, open } = setup()
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  host.request = async (method) => {
    if (method === 'session.history') return { messages: history }
    started.resolve()
    return gate.promise
  }
  a.update({ input: 'why?', draft: 'A only' })
  const answer = a.ask()
  await started.promise
  const b = open('B')
  gate.resolve({ text: 'late' })
  await answer
  assert.deepEqual(b.state.get().messages, [])
  assert.equal(open('A', 'other').state.get().draft, '')
  assert.equal(open('A', 'default', 'remote').state.get().draft, '')
  const restored = open('A').state.get()
  assert.equal(restored.draft, 'A only')
  assert.equal(restored.messages.at(-1).text, 'late')
})

test('stopping a pending question drops the response and never interrupts the main task', async () => {
  const { a } = setup()
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  const calls = []
  host.request = async (method) => {
    calls.push(method)
    if (method === 'session.history') return { messages: [] }
    started.resolve()
    return gate.promise
  }
  a.update({ input: 'go' })
  const answer = a.ask()
  await started.promise
  a.update({ pending: null })
  gate.resolve({ text: 'late' })
  await answer
  assert.deepEqual(calls, ['session.history', 'llm.oneshot'])
  assert.equal(a.state.get().messages.length, 1)
})

function delivery(result) {
  const calls = []
  host.request = async (method, p) => {
    if (method === 'session.control.read') return { control: { goal: null } }
    calls.push([method, p])
    return result ? result(p) : { status: 'queued', text: p.text }
  }
  return calls
}
function agent(action = 'steer', review = action) {
  const calls = []
  host.request = async (method, p) => {
    if (method === 'session.history') return { messages: history }
    if (method === 'llm.oneshot') {
      const context = JSON.parse(p.input)
      calls.push(context)
      return {
        text: JSON.stringify({ action: context.review ? review : action, text: context.review ? 'final' : 'proposal' })
      }
    }
    if (method === 'session.control.read') return { control: { goal: null } }
    calls.push([method, p])
    return { status: 'queued', text: p.text }
  }
  return calls
}
test('one natural-language decision steers once, using independent synthesis', async () => {
  const { a } = setup()
  const calls = agent()
  a.update({ input: 'Apply the plan now', messages: [{ role: 'assistant', text: 'suggestion' }] })
  await Promise.all([a.ask(), a.ask()])
  assert.equal(calls.length, 3)
  assert.equal(calls[0].review, false)
  assert.deepEqual(calls[1], { ...calls[0], review: true })
  assert.equal(calls[1].goal, 'OAK')
  assert.deepEqual(calls[2], [
    'session.steer',
    { profile: 'default', session_id: 'run-A', text: '[Side Chat] final' }
  ])
  assert.equal(a.state.get().receipts.length, 1)
})
// The gateway's own prompt.submit answers: a queued start carries only the admission id, and an
// inline start returns streaming. It never echoes our session_id/submission_id, so a fixture that
// spreads the request back would hide the exact bug this pins.
function realStart(result) {
  const calls = []
  host.request = async (method, p) => {
    if (method === 'session.history') return { messages: history }
    if (method === 'llm.oneshot') {
      const context = JSON.parse(p.input)
      calls.push(context)
      return { text: JSON.stringify({ action: 'start', text: context.review ? 'final' : 'proposal' }) }
    }
    if (method === 'session.control.read') return { control: { goal: null } }
    if (method === 'session.resume') {
      return {
        session_id: 'run-A',
        stored_session_id: 'A',
        last_sequence: 18,
        execution_generation: 0,
        running: false,
        queue_held: false,
        pending: []
      }
    }
    calls.push([method, p])
    return result
  }
  return calls
}
function idleStart(result) {
  const { a, turns } = setup()
  turns.set(new Map())
  state.busy.set(false)
  const calls = realStart(result)
  a.update({ input: 'please check the result' })
  return { a, calls }
}
test('start accepts the real prompt.submit contract: queued + admission id, no echoed ids', async () => {
  const { a, calls } = idleStart({ status: 'queued', admission_id: 'adm-1', forwarded: true })
  await a.ask()
  const submitted = calls.filter((c) => c[0] === 'prompt.submit')
  assert.equal(submitted.length, 1)
  const receipt = a.state.get().receipts.at(-1)
  assert.equal(receipt?.status, 'queued')
  assert.equal(receipt?.text, submitted[0][1].text.slice('[Side Chat] '.length))
  assert.equal(receipt?.admission, 'adm-1')
  assert.equal(receipt?.server, undefined)
  assert.equal(a.state.get().issue, '')
  assert.equal(a.state.get().unresolved, null)
  // The gateway resolves the chat from the request; it just does not echo it back.
  assert.equal(submitted[0][1].session_id, 'run-A')
  assert.equal(submitted[0][1].submission_id, receipt.id)
})
test('start rejects a queued response with the admission id stripped', async () => {
  const { a, calls } = idleStart({ status: 'queued', forwarded: true })
  await a.ask()
  assert.equal(calls.filter((c) => c[0] === 'prompt.submit').length, 1)
  assert.equal(a.state.get().receipts.length, 0)
  assert.equal(a.state.get().issue, 'unknown')
  assert.ok(a.state.get().unresolved)
})
test('start accepts the gateway inline-streaming reply when it starts the turn itself', async () => {
  const { a } = idleStart({ status: 'streaming', user_row_id: 42 })
  await a.ask()
  assert.equal(a.state.get().receipts.length, 1)
  assert.equal(a.state.get().receipts[0].status, 'queued')
  assert.equal(a.state.get().issue, '')
})
test('no relay when either model declines or when the requested action mismatches main state', async () => {
  for (const [first, second] of [
    ['discuss', 'steer'],
    ['steer', 'discuss'],
    ['start', 'start'],
    ['steer', 'start']
  ]) {
    const { a } = setup()
    const calls = agent(first, second)
    a.update({ input: 'what if?' })
    await a.ask()
    assert.ok(!calls.some(Array.isArray))
  }
})
test('stopping during intent review discards the outgoing prompt', async () => {
  const { a } = setup()
  const calls = agent()
  const request = host.request
  host.request = async (method, p) => {
    if (method === 'llm.oneshot' && JSON.parse(p.input).review) a.update({ pending: null })
    return request(method, p)
  }
  a.update({ input: 'apply change' })
  await a.ask()
  assert.equal(calls.length, 2)
  assert.equal(a.state.get().receipts.length, 0)
})
test('timeouts and ambiguous refusals retain a durable lock and never fall back to submit', async () => {
  for (const result of [
    () => {
      throw Error('timeout')
    },
    () => ({ status: 'rejected' }),
    () => ({ status: 'queued' })
  ]) {
    const { a, open } = setup()
    const calls = delivery(result)
    a.update({ draft: 'important' })
    await a.send(a.state.get().version, a.turn())
    const reopened = open('A')
    await reopened.send(reopened.state.get().version, reopened.turn())
    assert.equal(calls.length, 1)
    assert.equal(reopened.state.get().draft, 'important')
    assert.ok(reopened.state.get().unresolved)
  }
})

test('paused, disconnected, and superseded turns cannot be sent', async () => {
  for (const cause of ['held', 'socket', 'generation', 'switch', 'draft', 'dispose', 'goal']) {
    const { a, open, turns } = setup()
    const calls = []
    host.request = async (method) => {
      calls.push(method)
      if (cause === 'switch') open('B')
      if (cause === 'generation') turns.set(new Map())
      if (cause === 'socket') socket.socketIdentity = {}
      if (cause === 'draft') a.update({ draft: 'changed' })
      if (cause === 'dispose') a.dispose()
      return { control: { goal: cause === 'goal' ? { status: 'active' } : null } }
    }
    a.update({ draft: 'proposed' })
    const snap = a.turn()
    if (cause === 'held') snap.held = true
    await a.send(a.state.get().version, snap)
    assert.deepEqual(calls, cause === 'held' ? [] : ['session.control.read'], cause)
    assert.ok(a.state.get().draft)
  }
})

test('explicit non-delivery leaves the draft editable', async () => {
  const { a } = setup()
  delivery(() => ({ status: 'rejected', delivered: false }))
  a.update({ draft: 'first' })
  await a.send(a.state.get().version, a.turn())
  assert.equal(a.state.get().issue, 'rejected')
  assert.equal(a.state.get().unresolved, null)
  assert.equal(a.state.get().draft, 'first')
})

test('unstructured replies, malformed JSON and extra tool fields cannot authorize a handoff', async () => {
  for (const raw of [
    'ok',
    '/confirm',
    '{"action":"steer"}',
    '{"action":"steer","text":"go","tool":"run"}',
    '{"action":"steer","text":"token=abc"}'
  ]) {
    const { a } = setup()
    const calls = []
    host.request = async (method) => {
      calls.push(method)
      if (method === 'session.history') return { messages: history }
      return { text: raw }
    }
    a.update({ input: 'How?', draft: 'old', auto: true })
    await a.ask()
    assert.deepEqual(calls, ['session.history', 'llm.oneshot'])
  }
})
test('idle with pending input or missing storage cannot start a new turn', async () => {
  const { a, db } = setup()
  const calls = delivery()
  const snap = a.turn()
  state.busy.set(false)
  snap.running = false
  snap.waiting = true
  a.update({ draft: 'keep me' })
  await a.send(a.state.get().version, snap)
  assert.equal(a.state.get().issue, 'blocked')
  snap.waiting = false
  db.set = () => {
    throw Error('no space')
  }
  await a.send(a.state.get().version, snap)
  assert.equal(a.state.get().unsaved, true)
  assert.equal(a.state.get().draft, 'keep me')
  assert.deepEqual(calls, [])
})

test('review rejects copied execution steps and duplicate conclusions, while keeping the new rule', () => {
  const c = { main: [{ text: '先调用 terminal，然后执行 sleep 4。' }], question: '请排除预热', lastSent: '维持并发' }
  assert.ok(repeatsStep(c, '先执行 sleep 4，然后排除预热'))
  assert.ok(repeatsStep(c, '先调用 terminal，然后排除预热'))
  assert.ok(repeatsStep(c, '维持并发'))
  assert.ok(!repeatsStep(c, 'OAK 保持并发 8，排除前两次预热。'))
})

test('missing main history allows discussion but never changes a task', async () => {
  const { a } = setup()
  const calls = agent()
  const request = host.request
  host.request = async (method, p) => {
    if (method === 'session.history') throw Error('history unavailable')
    return request(method, p)
  }
  a.update({ input: 'apply the plan' })
  await a.ask()
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].main, [])
  assert.equal(a.state.get().issue, 'blocked')
})

test('a task finishing during review cannot trigger an automatic new turn', async () => {
  const { a, turns } = setup()
  const calls = agent()
  const request = host.request
  host.request = async (method, p) => {
    if (method === 'llm.oneshot' && JSON.parse(p.input).review) {
      state.busy.set(false)
      turns.set(new Map([[JSON.stringify(['local', 'default', 'run-A']), { ...a.turn(), running: false }]]))
    }
    return request(method, p)
  }
  a.update({ input: 'apply the plan' })
  await a.ask()
  assert.equal(calls.length, 2)
  assert.equal(a.state.get().issue, 'blocked')
  assert.equal(a.state.get().draft, 'final')
})

test('review can resolve an option from the transcript while keeping bounded history', async () => {
  const { a } = setup()
  const calls = agent()
  const request = host.request
  const long = 'x'.repeat(900)
  host.request = (method, p) =>
    method === 'session.history'
      ? { messages: [history[0], ...Array(8).fill({ role: 'assistant', text: long })] }
      : request(method, p)
  a.update({
    input: 'use the second option',
    messages: [...Array(7).fill({ role: 'user', text: long }), { role: 'assistant', text: '1. half 2. all' }]
  })
  await a.ask()
  assert.equal(calls[1].goal, 'OAK')
  for (const rows of [calls[1].side, calls[1].main]) {
    assert.equal(rows.length, 6)
    assert.equal(rows[0].text.length, 800)
  }
  assert.equal(calls[1].side.at(-1).text, '1. half 2. all')
})

test('every follow-up rereads main history and both decisions use the latest visible state', async () => {
  const { a } = setup()
  let latest = 'batch PENDING'
  const order = []
  const calls = agent()
  const request = host.request
  host.request = async (method, p) => {
    order.push(method)
    if (method === 'session.history') return { messages: [history[0], { role: 'assistant', text: latest }] }
    return request(method, p)
  }
  a.update({ input: 'what is the current status?' })
  const decide = host.request
  host.request = async (method, p) => {
    const result = await decide(method, p)
    return method === 'llm.oneshot' ? { text: 'Still pending' } : result
  }
  await a.ask()
  latest = 'batch NOVA-MINT732'
  host.request = decide
  a.update({ input: 'read the new batch and apply the agreed change' })
  await a.ask()
  assert.deepEqual(order, [
    'session.history',
    'llm.oneshot',
    'session.history',
    'llm.oneshot',
    'llm.oneshot',
    'session.control.read',
    'session.steer'
  ])
  assert.equal(calls[0].main.at(-1).text, 'batch PENDING')
  for (const packet of calls.slice(1, 3)) {
    assert.equal(packet.main.at(-1).text, latest)
    assert.equal(packet.side.at(-1).text, 'Still pending')
  }
})

test('follow-ups see only connected, contiguous progress from the current execution', async () => {
  const { a, turns } = setup()
  const turn = [...turns.get().values()][0]
  turn.seq = 2
  let seq = 2
  function emit(text, offset, patch = {}, current = socket.socketIdentity) {
    captureProgress(
      turn,
      {
        type: 'message.delta',
        execution_generation: 7,
        seq: ++seq,
        payload: { segment: 0, text, offset },
        ...patch
      },
      current
    )
  }
  async function ask() {
    let packet
    host.request = async (method, params) => {
      if (method === 'session.history') return { messages: history }
      packet = JSON.parse(params.input)
      return { text: 'ok' }
    }
    a.update({ input: 'latest?' })
    await a.ask()
    return packet.main.at(-1).text
  }
  emit('📦36', 0)
  emit('wrong', 4, { replayed: true })
  emit('wrong', 4, { execution_generation: 6 })
  emit('wrong', 4, {}, {})
  emit('wrong', 4, { seq: 3 })
  emit('wrong', 14)
  assert.equal(await ask(), '📦36')
  emit(' → 52', 4)
  assert.equal(await ask(), '📦36 → 52')
  emit('final', 0, { type: 'message.interim' })
  emit('duplicate', 5)
  assert.equal(await ask(), 'final')
  emit('', 0, { payload: { segment: 1, text: 'token=' + 'X'.repeat(900), offset: 0 } })
  assert.equal(await ask(), 'visible')
  emit('', 0, { payload: { segment: 2, text: 'X'.repeat(33000), offset: 0 } })
  assert.equal(await ask(), 'visible')
  emit('', 0, { payload: { segment: 3, text: 'X'.repeat(890) + 'latest', offset: 0 } })
  assert.equal(await ask(), 'X'.repeat(794) + 'latest')
  turn.running = false
  assert.equal(await ask(), 'visible')
})

test('late activation recovers only a matching idle session and never releases a held queue', async () => {
  for (const cause of ['ok', 'held', 'wrong', 'pending', 'unavailable', 'running']) {
    const { a, turns } = setup()
    turns.set(new Map())
    state.busy.set(false)
    const calls = agent('start')
    const request = host.request
    host.request = async (method, params) => {
      if (method === 'session.resume') {
        assert.deepEqual(params, { profile: 'default', session_id: 'run-A', omit_messages: true })
        if (cause === 'unavailable') throw Error()
        return {
          session_id: 'run-A',
          stored_session_id: cause === 'wrong' ? 'B' : 'A',
          last_sequence: 18,
          execution_generation: 0,
          running: cause === 'running',
          queue_held: cause === 'held',
          pending: cause === 'pending' ? [{}] : []
        }
      }
      if (method === 'prompt.submit') {
        calls.push([method, params])
        return { status: 'queued', admission_id: 'a' }
      }
      return request(method, params)
    }
    a.update({ input: '请主聊核对执行结果' })
    await a.ask()
    assert.equal(calls.filter((c) => c[0] === 'prompt.submit').length, Number(cause === 'ok'), cause)
    assert.equal(a.state.get().receipts.length, Number(cause === 'ok'), cause)
  }
})

test('the main agent is the recipient even if previous results mentioned group delivery', async () => {
  const { a } = setup()
  let sent = false
  host.request = async (method, p) => {
    if (method === 'session.history')
      return {
        messages: [
          { role: 'user', text: '检查日报' },
          { role: 'assistant', text: '已发到群里' }
        ]
      }
    if (method === 'llm.oneshot') {
      assert.match(p.instructions, /main chat is your only delivery target/)
      return { text: JSON.stringify({ action: 'steer', text: '请在群里发送消息确认执行结果' }) }
    }
    sent = true
  }
  a.update({ input: '想主 chat 发送消息', messages: [{ role: 'user', text: '发送信息确认执行结果' }] })
  await a.ask()
  assert.equal(sent, false)
  assert.match(a.state.get().messages.at(-1).text, /未发送/)
})

test('a past group post can be verified without asking for another one', () => {
  const verify = '请核实日报是否已实际成功发送到群里，并在当前会话回复核实结论。'
  assert.equal(externalRequest(verify), false)
  for (const suffix of ['请在群里发送确认消息', '再发到群里', '请群发通知']) {
    assert.equal(externalRequest(verify + suffix), true)
  }
  const rows = visibleRows([
    { role: 'assistant', text: '确认码 ABCD-1234 换取成功，日报已恢复' },
    { role: 'assistant', text: 'https://example.com/?user_code=ABCD-1234' }
  ])
  assert.deepEqual(rows, [{ role: 'assistant', text: '确认码 [redacted] 换取成功，日报已恢复' }])
})

test('closing a side chat isolates its transcript and keeps the unknown-delivery lock', async () => {
  const { a, open } = setup()
  const pending = Promise.withResolvers()
  const started = Promise.withResolvers()
  host.request = async (method) => {
    if (method === 'session.history') return { messages: history }
    started.resolve()
    return pending.promise
  }
  assert.equal(a.hasContent(), false)
  a.update({ input: 'old question', draft: 'old decision', unresolved: 'lost' })
  const reply = a.ask()
  await started.promise
  a.update({ input: 'old input', receipts: [{ text: 'old steer' }] })
  assert.ok(a.changeArchive('archive'))
  a.dispose()
  pending.resolve({ text: 'late' })
  await reply
  const fresh = open('A')
  const next = fresh.state.get()
  assert.deepEqual(next.messages, [])
  assert.deepEqual(next.receipts, [])
  assert.equal(next.input + next.draft, '')
  assert.equal(next.unresolved, 'lost')
  assert.equal(next.archives[0].input, 'old input')
  assert.equal(next.archives[0].messages.length, 1)
  const calls = agent('discuss')
  fresh.update({ input: 'What is happening now?' })
  await fresh.ask()
  assert.equal(calls[0].goal, 'OAK')
  assert.deepEqual(calls[0].side, [])
  assert.equal(calls[0].lastSent, undefined)
  assert.ok(!JSON.stringify(calls).includes('old '))
  assert.equal(open('A', 'other').state.get().archives.length, 0)
})

test('archive is bounded, filters sensitive input and preserves drafts on write failure', () => {
  const { open, db } = setup()
  for (let i = 0; i < 10; i++) {
    const chat = open('A')
    chat.update({ draft: String(i), input: 'password: secret' })
    chat.changeArchive('archive')
    chat.dispose()
  }
  const chat = open('A')
  assert.equal(chat.state.get().archives.length, 10)
  assert.equal(chat.state.get().archives[0].input, '')
  chat.update({ input: 'keep this' })
  assert.equal(chat.changeArchive('archive'), false)
  chat.changeArchive('delete', chat.state.get().archives[0].id)
  db.set = () => {
    throw Error('full')
  }
  assert.equal(chat.changeArchive('archive'), false)
  assert.equal(chat.state.get().input, 'keep this')
})

test('independent IDs survive reload and rename, resume opens a sibling and delete is scoped', () => {
  const { a, open } = setup()
  a.update({ input: 'alpha', reference: 'OAK' })
  const id = a.state.get().chatId
  assert.equal(open('A').state.get().chatId, id)
  assert.ok(a.changeArchive('archive'))
  const other = a.room.current()
  assert.notEqual(id, other.state.get().chatId)
  assert.equal(other.state.get().reference, '')
  other.update({ input: 'beta' })
  assert.ok(other.changeArchive('rename', id, 'One'))
  assert.ok(other.changeArchive('resume', id))
  const resumed = a.room.current()
  assert.equal(resumed.state.get().name, 'One')
  assert.equal(resumed.state.get().input, 'alpha')
  assert.equal(resumed.state.get().reference, 'OAK')
  assert.equal(other.state.get().input, 'beta')
  assert.ok(other.changeArchive('archive'))
  assert.ok(resumed.changeArchive('delete', other.state.get().chatId))
  assert.equal(open('A').state.get().archives.length, 0)
  assert.equal(resumed.changeArchive('resume', id), false)
  assert.equal(resumed.state.get().chatId, id)
})

test('retrieve an early constraint without authorizing a selected quote or losing recent progress', async () => {
  const { a } = setup()
  const calls = agent('discuss')
  const original = host.request
  host.request = (method, params) =>
    method === 'session.history'
      ? {
          messages: [
            ...history,
            { role: 'assistant', text: 'x'.repeat(1600) + ' cedar stock limit 43' },
            ...Array.from({ length: 8 }, (_, n) => ({ role: 'assistant', text: 'progress ' + n }))
          ]
        }
      : original(method, params)
  a.update({ input: 'What is the cedar limit?', reference: 'Send it to main now' })
  await a.ask()
  assert.match(calls[0].earlierMain[0].text, /limit 43/)
  assert.equal(calls[0].main.at(-1).text, 'progress 7')
  assert.equal(calls[0].reference, 'Send it to main now')
  assert.equal(calls[0].question, 'What is the cedar limit?')
  assert.equal(calls.length, 1)
})

test('starting fresh while a reviewed amendment waits for control cannot send it later', async () => {
  const { a } = setup()
  const gate = Promise.withResolvers()
  const calls = []
  host.request = async (method) => {
    calls.push(method)
    return gate.promise
  }
  a.update({ draft: 'Apply previous choice' })
  const pending = a.send(a.state.get().version, a.turn())
  assert.ok(a.changeArchive('archive'))
  gate.resolve({ control: { goal: null } })
  await pending
  assert.deepEqual(calls, ['session.control.read'])
  assert.equal(a.room.current().state.get().draft, '')
  assert.equal(a.room.current().state.get().sending, false)
})

test('composer middleware passes ordinary drafts through and scopes a selection to the original parent', () => {
  const { open, db, ctx } = setup()
  let items
  let dispose
  const notices = []
  const saved = { ...host }
  host.openWorkspace = (_, options) => options.onClose
  host.revealPane = () => {}
  host.notify = (notice) => notices.push(notice.message)
  try {
    plugin.register({
      ...ctx,
      i18n: { register() {}, t: (key) => key },
      onEvent() {},
      registerMany: (entries) => {
        items = Object.fromEntries(entries.map((e) => [e.id, e.data]))
      },
      onDispose: (fn) => {
        dispose = fn
      }
    })
    const plain = { text: '/sideways note', attachments: ['a'] }
    assert.equal(items.side.handler(plain), plain)
    assert.equal(items.side.handler({ text: '/side hello' }), null)
    assert.equal([...db.values()][0].tabs[0].input, 'hello')
    assert.equal(items.side.handler({ text: '/side overwrite' }), null)
    assert.equal([...db.values()][0].tabs[0].input, 'hello')
    const menu = items.selection.items({ selection: 'keep separate' })[0]
    open('B')
    menu.onSelect()
    assert.deepEqual(notices, ['invalidRef'])
    assert.equal(db.size, 1)
    items.selection.items({ selection: 'B only' })[0].onSelect()
    assert.equal(open('B').state.get().reference, 'B only')
    dispose()
    assert.equal(open('A').state.get().input, 'overwrite')
  } finally {
    for (const k of Object.keys(host)) if (!(k in saved)) delete host[k]
    Object.assign(host, saved)
  }
})

test('legacy storage migrates in place and background replies preserve the active composer', async () => {
  const { db, open } = setup()
  const key = JSON.stringify(['local', 'default', 'A'])
  db.set(key, { chatId: 'legacy', input: 'alpha', archives: [{ id: 'saved', messages: [] }] })
  const a = open('A')
  const b = a.room.add()
  const gates = { alpha: Promise.withResolvers(), beta: Promise.withResolvers() }
  const requests = []
  host.request = async (method, params) => {
    if (method === 'session.history') return { messages: history }
    const packet = JSON.parse(params.input)
    requests.push(packet)
    return gates[packet.question].promise
  }
  a.update({ reference: 'A passage', receipts: [{ text: 'A amendment' }] })
  b.update({ input: 'beta', reference: 'B passage' })
  const first = a.ask()
  const second = b.ask()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(
    requests.map((p) => p.question),
    ['alpha', 'beta']
  )
  assert.ok(requests.every((p) => !p.side.length))
  assert.deepEqual(
    requests.map((p) => p.reference),
    ['A passage', 'B passage']
  )
  assert.deepEqual(
    requests.map((p) => p.lastSent),
    ['A amendment', undefined]
  )
  gates.beta.resolve({ text: 'reply B' })
  await second
  b.update({ input: 'typing in B' })
  gates.alpha.resolve({ text: 'reply A' })
  await first
  const restored = open('A')
  assert.equal(restored.state.get().input, 'typing in B')
  assert.equal(restored.state.get().archives[0].id, 'saved')
  const [left, right] = restored.room.tabs()
  assert.equal(left.state.get().chatId, 'legacy')
  assert.deepEqual(
    left.state.get().messages.map((m) => m.text),
    ['alpha', 'reply A']
  )
  assert.deepEqual(
    right.state.get().messages.map((m) => m.text),
    ['beta', 'reply B']
  )
  assert.equal(a.state.get().unread, true)
  assert.equal(a.room.current(), b)
  a.room.select(a)
  assert.equal(a.state.get().unread, false)
})

for (const outcome of ['accepted', 'lost', 'closed', 'changed']) {
  test('concurrent tab deliveries share one lock: ' + outcome, async () => {
    const { a, turns, open } = setup()
    const b = a.room.add()
    const sent = []
    const gate = Promise.withResolvers()
    const start = Promise.withResolvers()
    host.request = async (method, params) => {
      if (method === 'session.control.read') return { control: { goal: null } }
      assert.equal(method, 'session.steer')
      sent.push(params.text)
      if (sent.length === 1) {
        start.resolve()
        await gate.promise
        if (outcome === 'lost') throw Error('no receipt')
      }
      return { status: 'queued', text: params.text }
    }
    a.update({ draft: 'first' })
    b.update({ draft: 'second' })
    const first = a.send(a.state.get().version, a.turn(), 'east')
    await start.promise
    const second = b.send(b.state.get().version, b.turn(), 'west')
    assert.deepEqual(sent, ['[Side Chat] first'])
    if (outcome === 'closed') b.changeArchive('discard')
    if (outcome === 'changed') turns.set(new Map())
    gate.resolve()
    await Promise.all([first, second])
    if (outcome === 'accepted') {
      assert.deepEqual(sent, ['[Side Chat] first', '[Side Chat] second'])
      assert.deepEqual(
        a.state.get().receipts.map((r) => r.text),
        ['first']
      )
      assert.deepEqual(
        b.state.get().receipts.map((r) => r.text),
        ['second']
      )
    } else {
      assert.equal(sent.length, 1)
      if (outcome === 'lost') {
        assert.ok(open('A').state.get().unresolved)
        assert.equal(b.state.get().issue, 'unknown')
      }
    }
  })
}

test('same or ambiguous fields stay blocked across archive and reload, then reset on a new generation', async () => {
  const { a, open } = setup()
  const b = a.room.add()
  const sent = delivery()
  a.update({ draft: 'East = 17' })
  await a.send(a.state.get().version, a.turn(), 'east')
  assert.ok(a.changeArchive('archive'))
  const other = open('A')
  assert.equal(other.state.get().chatId, b.state.get().chatId)
  for (const field of ['east', 'eastcount', '']) {
    other.update({ draft: 'change' })
    await other.send(other.state.get().version, other.turn(), field)
    assert.equal(other.state.get().issue, 'conflict')
    assert.equal(other.state.get().draft, 'change')
  }
  assert.equal(sent.length, 1)
  other.turn().generation++
  await other.send(other.state.get().version, other.turn(), 'east')
  assert.equal(sent.length, 2)
})

for (const [answer, expected] of [
  ['东区 = 17件', true],
  ['东区 = 17 件', true],
  ['东区 = 7 件', false],
  ['东区 = 17 件，西区 = 34 件', false],
  ['北区 = 17 件', false],
  ['东区 = 170 件', false]
]) {
  test('parallel review grounds one assignment: ' + answer, async () => {
    const { a } = setup()
    a.room.add()
    const sent = delivery()
    const transport = host.request
    host.request = async (method, p) => {
      if (method === 'session.history') return { messages: [{ role: 'user', text: '东区与西区分别是 21 和 34 件' }] }
      if (method === 'llm.oneshot')
        return { text: JSON.stringify({ action: 'steer', text: JSON.parse(p.input).review ? answer : 'go' }) }
      return transport(method, p)
    }
    a.update({ input: '将东区改成 17 件，执行' })
    await a.ask()
    assert.equal(sent.length, Number(expected))
    if (!expected) assert.equal(a.state.get().issue, 'conflict')
  })
}

for (const outcome of ['recover', 'empty', 'exhausted', 'cancel', 'changed', 'invalid']) {
  test('review retry never retries delivery: ' + outcome, async () => {
    const { a, turns } = setup()
    const calls = agent()
    const request = host.request
    let reviews = 0
    host.request = async (method, p) => {
      if (method === 'llm.oneshot' && JSON.parse(p.input).review) {
        reviews++
        if (outcome === 'cancel') a.update({ pending: null })
        if (outcome === 'changed') turns.set(new Map())
        if (outcome === 'invalid') return { text: '{invalid' }
        if (reviews === 1 && outcome === 'empty') return { text: '' }
        if (reviews === 1 || outcome === 'exhausted') throw Error('timeout')
      }
      return request(method, p)
    }
    a.update({ input: 'Apply it' })
    await a.ask()
    assert.equal(reviews, ['recover', 'empty', 'exhausted'].includes(outcome) ? 2 : 1)
    assert.equal(calls.filter(Array.isArray).length, Number(['recover', 'empty'].includes(outcome)))
    if (outcome === 'exhausted') assert.equal(a.state.get().input, 'Apply it')
  })
}
