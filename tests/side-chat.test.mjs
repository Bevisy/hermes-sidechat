import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

const atom = value => ({
  get: () => value,
  set: v => {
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
  computed: (deps, read) => ({ get: () => read(...deps.map(d => d.get())) })
}
const shims = {
  '@hermes/plugin-sdk':
    'export const {atom, computed, host}=globalThis.testSDK; export let Button, CopyButton, MessageTextContent, PixelIcon, composerInputBacking, composerSurfaceRing, useActiveComposerClaim, Textarea, KEYBINDS_AREA, PALETTE_AREA, usePluginI18n, useValue',
  react: 'export let createElement, useEffect, useRef'
}
const hooks = registerHooks({
  resolve(name, ctx, next) {
    return Object.hasOwn(shims, name)
      ? { url: 'data:text/javascript,' + encodeURIComponent(shims[name]), shortCircuit: true }
      : next(name, ctx)
  }
})
const { externalRequest, captureProgress, createSession, visibleRows, repeatsStep } = await import('../desktop/plugin.js')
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
    return createSession(ctx, JSON.stringify([connectionId, profile, name, 'run-' + name]), turns)
  }
  return { open, a: open('A'), turns, db }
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
  host.request = async method => {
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
  host.request = async method => {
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
    return result ? result(p) : { status: 'queued', text: p.text, execution_generation: 7 }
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
    return { status: 'queued', text: p.text, execution_generation: 7 }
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
    { profile: 'default', session_id: 'run-A', execution_generation: 7, text: '[Side Chat] final' }
  ])
  assert.equal(a.state.get().receipts.length, 1)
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
    () => ({ status: 'queued', execution_generation: 9 })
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
    host.request = async method => {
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
    host.request = async method => {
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
    captureProgress(turn, {
      type: 'message.delta', execution_generation: 7, seq: ++seq,
      payload: { segment: 0, text, offset }, ...patch
    }, current)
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
  emit('', 0, { payload: { segment: 3, text: 'X'.repeat(890)+'latest', offset: 0 } })
  assert.equal(await ask(), 'X'.repeat(794)+'latest')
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
          session_id: 'run-A', stored_session_id: cause === 'wrong' ? 'B' : 'A',
          last_sequence: 18, execution_generation: 0, running: cause === 'running',
          queue_held: cause === 'held', pending: cause === 'pending' ? [{}] : []
        }
      }
      if (method === 'prompt.submit') {
        calls.push([method, params])
        return { status: 'queued', admission_id: 'a', ...params }
      }
      return request(method, params)
    }
    a.update({ input: '请主聊核对执行结果' })
    await a.ask()
    assert.equal(calls.filter(c => c[0] === 'prompt.submit').length, Number(cause === 'ok'), cause)
    assert.equal(a.state.get().receipts.length, Number(cause === 'ok'), cause)
  }
})

test('the main agent is the recipient even if previous results mentioned group delivery', async () => {
  const { a } = setup()
  let sent = false
  host.request = async (method, p) => {
    if (method === 'session.history') return { messages: [
      { role: 'user', text: '检查日报' }, { role: 'assistant', text: '已发到群里' }
    ] }
    if (method === 'llm.oneshot') {
      assert.match(p.instructions, /main chat is your only delivery target/)
      return { text: JSON.stringify({ action: 'steer', text: '请在群里发送消息确认执行结果' }) }
    }
    sent = true
  }
  a.update({ input: '想主 chat 发送消息', messages: [{role:'user', text:'发送信息确认执行结果'}] })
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
