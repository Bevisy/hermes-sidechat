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
globalThis.testSDK.useComposerSession = () => ({
  sessionId: state.focusedSessionId.get(),
  storedSessionId: state.focusedStoredSessionId.get()
})
const shims = {
  '@hermes/plugin-sdk':
    'export const {atom, computed, host, useComposerSession}=globalThis.testSDK; export const COMPOSER_AREAS={middleware:"middleware",contextMenu:"contextMenu"}; export let Dialog, DialogContent, DialogTitle, DialogDescription, DialogFooter, Button, CopyButton, MessageTextContent, PixelIcon, composerInputBacking, composerSurfaceRing, useActiveComposerClaim, Textarea, KEYBINDS_AREA, PALETTE_AREA; export const usePluginI18n=()=>k=>k, useValue=a=>a.get()',
  react:
    'export const createElement=(fn,props)=>props ?? fn(), useEffect=fn=>fn(); export let useRef, useState'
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
  modelLabel,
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
        text: JSON.stringify({
          action: context.review ? review : action,
          text: context.review ? 'final' : 'proposal'
        })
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
    assert.deepEqual(calls, [
      'session.history',
      'llm.oneshot',
      ...(raw.startsWith('{') ? [] : ['session.history'])
    ])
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
  const c = {
    main: [{ text: '先调用 terminal，然后执行 sleep 4。' }],
    question: '请排除预热',
    lastSent: '维持并发'
  }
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
    'session.history',
    'llm.oneshot',
    'llm.oneshot',
    'session.history',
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
  assert.equal(await ask(), 'visible')
  emit('📦36 → 52', 0, { type: 'message.interim' })
  assert.equal(await ask(), '📦36 → 52')
  emit('final', 0, { type: 'message.interim', payload: { segment: 1, text: 'final' } })
  emit('duplicate', 5)
  assert.equal(await ask(), 'final')
  emit('', 0, { payload: { segment: 2, text: 'token=' + 'X'.repeat(900), offset: 0 } })
  assert.equal(await ask(), 'visible')
  emit('', 0, { payload: { segment: 3, text: 'X'.repeat(33000), offset: 0 } })
  assert.equal(await ask(), 'visible')
  emit('', 0, { payload: { segment: 4, text: 'X'.repeat(890) + 'latest', offset: 0 } })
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
        return { status: 'queued', admission_id: 'a', ...params }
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

for (const outcome of ['accepted', 'lost', 'closed', 'changed', 'history']) {
  test('concurrent tab deliveries share one lock: ' + outcome, async () => {
    const { a, turns, open } = setup()
    const b = a.room.add()
    const sent = []
    const gate = Promise.withResolvers()
    const start = Promise.withResolvers()
    host.request = async (method, params) => {
      if (method === 'session.history')
        return {
          messages: outcome === 'history' ? [...history, { role: 'assistant', text: 'new fact' }] : history
        }
      if (method === 'session.control.read') return { control: { goal: null } }
      assert.equal(method, 'session.steer')
      sent.push(params.text)
      if (sent.length === 1) {
        start.resolve()
        await gate.promise
        if (outcome === 'lost') throw Error('no receipt')
      }
      return { status: 'queued', execution_generation: 7, text: params.text }
    }
    a.update({ draft: 'first' })
    b.update({ draft: 'second' })
    const first = a.send(a.state.get().version, a.turn(), 'east')
    await start.promise
    const second = b.send(b.state.get().version, b.turn(), 'west', 'steer', undefined, visibleRows(history))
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
      if (outcome === 'history') assert.equal(b.state.get().issue, 'stale')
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
      if (method === 'session.history')
        return { messages: [{ role: 'user', text: '东区与西区分别是 21 和 34 件' }] }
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

// Render only the workspace binding, then drive its real event and middleware registrations.
function portal(t, pending = []) {
  const { ctx } = setup()
  const saved = { ...host }
  let composer, render, mount
  const events = {}
  host.notify = () => {}
  host.openWorkspace = (_, options) => {
    render = options.render
    return options.onClose
  }
  host.revealPane = () => {}
  plugin.register({
    ...ctx,
    i18n: { register() {}, t: (key) => key },
    onEvent: (name, fn) => {
      events[name] = fn
    },
    registerMany: (entries) => {
      composer = entries.find((e) => e.id === 'side').data.handler
      mount = entries.find((e) => e.id === 'owner').render
      mount()
    },
    onDispose: (fn) =>
      t.after(() => {
        fn()
        for (const k of Object.keys(host)) if (!(k in saved)) delete host[k]
        Object.assign(host, saved)
      })
  })
  let seq = 0
  const info = (patch = {}) =>
    events['session.info']({
      profile: 'default',
      session_id: 'run-A',
      seq: ++seq,
      payload: {
        stored_session_id: 'A',
        running: true,
        execution_generation: 7,
        queue_held: false,
        pending,
        ...patch
      }
    })
  info()
  assert.equal(composer({ text: '/side' }), null)
  function emit(type, payload, patch = {}) {
    events[type]({
      type,
      profile: 'default',
      session_id: 'run-A',
      seq: ++seq,
      execution_generation: 7,
      payload,
      ...patch
    })
  }
  return { composer, info, mount, emit, room: render().room }
}

test('the inherited label follows the parent model across sibling tabs without changing their drafts', (t) => {
  const { room, info } = portal(t)
  const a = room.current()
  a.update({ input: 'private' })
  const b = room.add()
  info({ model: 'zhipu/glm-5.3-flash' })
  assert.equal(modelLabel(a.turn().model), 'GLM 5.3 · Flash')
  info({ model: 'selfhost/DeepSeek-V4.1-Flash' })
  assert.equal(modelLabel(a.turn().model), 'DeepSeek V4.1 · Flash')
  assert.equal(b.turn().model, a.turn().model)
  assert.equal(a.state.get().input, 'private')
  assert.equal(b.state.get().input, '')
  assert.equal(modelLabel('openai/gpt-5.3'), 'GPT-5.3')
})

test('only the live admission can coexist with one queued follow-up per generation', async (t) => {
  const { room } = portal(t, [{ status: 'started', execution_generation: 7, steering: false }])
  const chat = room.current()
  const calls = agent('queue')
  const request = host.request
  host.request = async (method, p) => {
    if (method !== 'prompt.submit') return request(method, p)
    calls.push([method, p])
    return { ...p, admission_id: 'queued-id', status: 'queued' }
  }
  chat.update({ input: 'after this, check stock' })
  await chat.ask()
  assert.equal(chat.state.get().receipts[0].status, 'deferred')
  chat.update({ draft: 'second task' })
  await chat.send(chat.state.get().version, chat.turn(), '', 'queue')
  assert.equal(chat.state.get().issue, 'blocked')
  const writes = calls.filter(Array.isArray)
  assert.equal(writes.length, 1)
  assert.equal(writes[0][0], 'prompt.submit')
  assert.equal(writes[0][1].text, '[Side Chat] final')
  assert.ok(writes[0][1].queued && writes[0][1].submission_id)
})
test('unknown, queued, held, transferring and foreign-generation work block Queue', async (t) => {
  const { room, info } = portal(t)
  const a = room.current()
  for (const patch of [
    { pending: null },
    { pending: [{}] },
    { pending: [{ status: 'queued' }] },
    { pending: [{ status: 'started', execution_generation: 7, steering: true }] },
    { pending: [{ status: 'started', execution_generation: 8 }] },
    { queue_held: true }
  ]) {
    info(patch)
    const calls = agent('queue')
    a.update({ input: 'queue the next task' })
    await a.ask()
    assert.equal(calls.filter(Array.isArray).length, 0)
    assert.ok(['blocked', 'paused'].includes(a.state.get().issue))
  }
})
test('routing disagreements never fall back to a different action', async (t) => {
  const { room } = portal(t)
  const a = room.current()
  for (const pair of [
    ['queue', 'context'],
    ['context', 'steer'],
    ['steer', 'queue'],
    ['context', 'discuss']
  ]) {
    const calls = agent(...pair)
    a.update({ input: 'what should we do?' })
    await a.ask()
    assert.equal(room.note.get(), null)
    assert.equal(calls.filter(Array.isArray).length, 0)
  }
})
test('Context is one-shot and skips retries, slash commands, attachments and other parents', async (t) => {
  const { room, composer, info } = portal(t)
  const a = room.current()
  const calls = agent('context')
  a.update({ input: 'add background to my next message' })
  await a.ask()
  assert.equal(calls.filter(Array.isArray).length, 0)
  assert.equal(room.note.get().text, 'final')
  const draft = { text: 'continue', attachments: undefined }
  for (const skip of [
    { text: 'retry' },
    { ...draft, text: '/help' },
    { ...draft, attachments: [{}] },
    { ...draft, userText: 'edited' }
  ])
    assert.equal(composer(skip), skip)
  state.focusedStoredSessionId.set('B')
  assert.equal(composer(draft), draft)
  state.focusedStoredSessionId.set('A')
  state.busy.set(false)
  info({ running: false })
  assert.deepEqual(composer(draft), {
    ...draft,
    userText: 'continue',
    text: 'continue\n\n[Side Chat context] "final"'
  })
  assert.equal(room.note.get(), null)
  assert.equal(composer(draft), draft)
  assert.equal(a.state.get().receipts[0].status, 'attached')
})
test('a later Context receipt cannot inherit evidence from a prior Steer', async (t) => {
  const { room, composer, emit, info } = portal(t)
  const a = room.current()
  agent()
  a.update({ draft: 'Apply my decision' })
  await a.send(a.state.get().version, a.turn())
  emit('message.complete', { outcome: 'completed', text: 'OLD' })
  assert.equal(a.state.get().result.reply, 'OLD')
  state.busy.set(false)
  info({ running: false })
  agent('context')
  a.update({ input: 'Attach a note to my next message' })
  await a.ask()
  composer({ text: 'continue', attachments: [] })
  assert.equal(a.state.get().receipts.at(-1).status, 'attached')
  assert.equal(a.state.get().result, undefined)
})

test('a sibling cannot read, replace or cancel pending context', async (t) => {
  const { room } = portal(t)
  const a = room.current()
  agent('context')
  a.update({ input: 'add background' })
  await a.ask()
  const note = room.note.get()
  const b = room.add()
  for (const action of ['context', 'cancel']) {
    const calls = agent(action)
    b.update({ input: 'do it' })
    await b.ask()
    assert.equal(calls[0].pendingContext, undefined)
    assert.equal(room.note.get(), note)
  }
  const calls = agent('cancel')
  a.update({ input: 'cancel the note' })
  await a.ask()
  assert.equal(calls[0].pendingContext, 'final')
  assert.equal(room.note.get(), null)
  assert.equal(a.state.get().issue, 'cancelled')
})
test('closing or changing generation prevents stale Context delivery', async (t) => {
  const { room, info, composer } = portal(t)
  for (const change of ['close', 'advance']) {
    const a = room.current()
    agent('context')
    a.update({ input: 'add background' })
    await a.ask()
    assert.ok(room.note.get())
    if (change === 'close') assert.ok(a.changeArchive('archive'))
    else info({ execution_generation: 8 })
    const draft = { text: 'continue', attachments: undefined }
    assert.equal(composer(draft), draft)
    assert.equal(room.note.get(), null)
  }
})

test('multiple mounted composers block Context even with matching session IDs', async (t) => {
  const { room, composer, mount } = portal(t)
  const a = room.current()
  agent('context')
  a.update({ input: 'attach this for later' })
  await a.ask()
  assert.ok(room.note.get())
  mount()
  const draft = { text: 'next task', attachments: [] }
  assert.equal(composer(draft), draft)
  assert.equal(a.state.get().issue, 'expired')
  assert.equal(room.note.get(), null)
})

test('a Queue acknowledgement for a different submission locks every tab without retry', async (t) => {
  const { room } = portal(t)
  const a = room.current()
  const b = room.add()
  const calls = agent('queue')
  const request = host.request
  host.request = async (method, p) => {
    if (method !== 'prompt.submit') return request(method, p)
    calls.push([method, p])
    return { ...p, status: 'queued', admission_id: 'other', submission_id: 'different' }
  }
  a.update({ input: 'do this afterwards' })
  await a.ask()
  assert.ok(a.state.get().unresolved)
  assert.equal(b.state.get().unresolved, a.state.get().unresolved)
  b.update({ input: 'and then do this' })
  await b.ask()
  assert.equal(calls.filter(Array.isArray).length, 1)
  assert.equal(b.state.get().issue, 'unknown')
})

test('an accepted Queue decision cannot become an idle start while under review', async (t) => {
  const { room, info } = portal(t)
  const a = room.current()
  const calls = agent('queue')
  const request = host.request
  host.request = async (method, p) => {
    if (method === 'llm.oneshot' && JSON.parse(p.input).review) {
      state.busy.set(false)
      info({ running: false })
    }
    return request(method, p)
  }
  a.update({ input: 'afterwards ask main for a report' })
  await a.ask()
  assert.equal(calls.filter(Array.isArray).length, 0)
  assert.equal(a.state.get().issue, 'blocked')
})

for (const action of ['queue', 'context', 'steer']) {
  test(action + ' never expands a generated file reference in main', async (t) => {
    const { room } = portal(t)
    const calls = agent(action)
    const request = host.request
    host.request = async (method, p) => {
      if (method === 'llm.oneshot' && JSON.parse(p.input).review)
        return { text: JSON.stringify({ action, text: '@file:private.txt' }) }
      return request(method, p)
    }
    const a = room.current()
    a.update({ input: 'share the conclusion' })
    await a.ask()
    assert.equal(calls.filter(Array.isArray).length, 0)
    assert.equal(room.note.get(), null)
    assert.equal(a.state.get().issue, 'blocked')
  })
}

test('same-turn progress invalidates both inferences and a second change blocks delivery', async () => {
  for (const when of ['intent', 'review', 'history', 'control', 'twice', 'unavailable', 'action', 'retry']) {
    const { a, turns } = setup()
    const turn = [...turns.get().values()][0]
    turn.seq = 1
    let seq = 1,
      n = 0,
      reads = 0
    const emit = (text) =>
      captureProgress(
        turn,
        {
          type: 'message.interim',
          execution_generation: 7,
          seq: ++seq,
          payload: { segment: seq, text }
        },
        socket.socketIdentity
      )
    if (when !== 'history') emit('36')
    const seen = [],
      sent = []
    host.request = async (method, p) => {
      if (method === 'session.history') {
        reads++
        if (when === 'unavailable' && reads > 1) throw Error('offline')
        return {
          messages:
            when === 'history'
              ? [history[0], { role: 'assistant', text: reads === 1 ? '36' : '52' }]
              : history
        }
      }
      if (method === 'llm.oneshot') {
        const q = JSON.parse(p.input)
        const count = q.main.at(-1).text
        seen.push([q.review, count])
        if (++n === 1 && when === 'intent') emit('52')
        if (when === 'retry' && n === 2) return { text: '' }
        if (when === 'retry' && n === 3) emit('52')
        if (q.review && (when === 'twice' || (n === 2 && ['review', 'action'].includes(when))))
          emit(n === 2 ? '52' : '70')
        const action = when === 'action' && n > 2 ? 'context' : 'steer'
        return { text: JSON.stringify({ action, text: 'apply ' + count }) }
      }
      if (method === 'session.control.read') {
        if (when === 'control') emit('52')
        return { control: { goal: null } }
      }
      assert.equal(method, 'session.steer')
      sent.push(p.text)
      return { status: 'queued', text: p.text, execution_generation: 7 }
    }
    a.update({ input: 'apply the latest count' })
    await a.ask()
    const allow = ['intent', 'review', 'history'].includes(when)
    assert.deepEqual(sent, allow ? ['[Side Chat] apply 52'] : [], when)
    if (allow)
      assert.deepEqual(seen.slice(-2), [
        [false, '52'],
        [true, '52']
      ])
    else assert.ok(a.state.get().issue)
    if (['action', 'retry'].includes(when)) assert.equal(n, 3)
    assert.ok(n <= 4)
    assert.equal(a.state.get().messages.filter((m) => m.role === 'user').length, 1)
  }
})

test('receipt evidence requires a matching tool started after acknowledgement and a same-turn reply', async (t) => {
  const { room, emit } = portal(t)
  const a = room.current()
  agent()
  emit('tool.start', { tool_id: 'before' })
  a.update({ input: 'Apply this change' })
  await a.ask()
  assert.equal(a.state.get().receipts[0].status, 'accepted')
  assert.equal(a.state.get().result, undefined)
  const complete = { outcome: 'completed', text: 'RIVER-41' }
  for (const patch of [
    { execution_generation: 8 },
    { replayed: true },
    { profile: 'other' },
    { session_id: 'run-B' },
    { seq: 1 }
  ])
    emit('message.complete', complete, patch)
  assert.equal(a.state.get().result, undefined)
  emit('tool.start', { tool_id: 'new' })
  emit('tool.complete', {
    tool_id: 'new',
    result: JSON.stringify({ exit_code: 0, output: 'RIVER-41\n', diagnostics: 'hidden' })
  })
  emit('message.complete', complete)
  emit('message.complete', { ...complete, text: 'RIVER-42' })
  const packet = { evidence: 'matched', reply: 'RIVER-41' }
  assert.deepEqual(a.state.get().result, packet)
  const calls = agent('discuss')
  a.update({ input: 'Did it apply?' })
  await a.ask()
  assert.deepEqual(calls[0].lastSteerResult, packet)
  assert.ok(!JSON.stringify(calls).includes('diagnostics'))
  room.add()
  assert.equal(room.current().state.get().result, undefined)
})

test('an old, failing or unrelated tool cannot corroborate a reply, and sensitive text stays out', async (t) => {
  const { room, emit, info } = portal(t)
  const a = room.current()
  for (const kind of ['old', 'failed', 'other', 'secret', 'cancelled']) {
    agent()
    info({ running: false })
    info()
    a.update({ draft: 'Apply ' + kind })
    await a.send(a.state.get().version, a.turn())
    assert.equal(a.state.get().result, undefined)
    if (kind !== 'old') emit('tool.start', { tool_id: 'new' })
    emit('tool.complete', {
      tool_id: kind === 'other' ? 'else' : 'new',
      result: { exit_code: kind === 'failed' ? 1 : 0, output: 'test' }
    })
    emit('message.complete', {
      outcome: kind === 'cancelled' ? 'cancelled' : 'completed',
      text: kind === 'secret' ? 'token=private' : 'test'
    })
    assert.deepEqual(
      a.state.get().result,
      ['secret', 'cancelled'].includes(kind)
        ? { evidence: 'noResult', reply: '' }
        : { evidence: 'replied', reply: 'test' },
      kind
    )
  }
})

test('approval, clarification and terminal state are scoped to the main turn', (t) => {
  const { room, emit, info } = portal(t)
  const a = room.current()
  emit('approval.request', {})
  assert.equal(a.turn().prompt, 'approval')
  emit('clarify.request', {}, { execution_generation: 6 })
  assert.equal(a.turn().prompt, 'approval')
  emit('approval.cancelled', {})
  assert.equal(a.turn().prompt, undefined)
  info({ prompts: [{ kind: 'clarify' }] })
  assert.equal(a.turn().prompt, 'clarify')
  emit('message.complete', { outcome: 'failed' })
  info({ running: false })
  assert.equal(a.turn().outcome, 'failed')
  info({ execution_generation: 8 })
  assert.equal(a.turn().outcome, undefined)
})

test('short follow-ups use the prior subject to recover a distant constraint', async () => {
  const { a } = setup()
  const calls = agent('discuss')
  const request = host.request
  host.request = (method, p) =>
    method === 'session.history'
      ? {
          messages: [
            history[0],
            { role: 'user', text: 'Cedar capacity 43 crates' },
            ...Array.from({ length: 10 }, (_, i) => ({ role: 'assistant', text: 'progress ' + i }))
          ]
        }
      : request(method, p)
  a.update({ messages: [{ role: 'user', text: 'What is the Cedar capacity?' }], input: 'And now?' })
  await a.ask()
  assert.equal(calls[0].earlierMain[0].text, 'Cedar capacity 43 crates')
})

test('a missing live range blocks handoff until a complete replacement arrives', async (t) => {
  const { room, emit, info } = portal(t)
  const a = room.current()
  emit('message.delta', { segment: 0, offset: 0, text: '36' })
  const calls = agent()
  const request = host.request
  host.request = async (method, params) => {
    const result = await request(method, params)
    if (method === 'llm.oneshot' && calls.length === 1)
      emit('message.delta', { segment: 0, offset: 8, text: '52' })
    return result
  }
  a.update({ input: 'Use the latest' })
  await a.ask()
  assert.equal(calls.some(Array.isArray), false)
  info()
  assert.ok(a.guard(a.turn()))
  assert.ok(!(await a.refresh()).some((row) => row.text === '36'))
  emit('message.interim', { segment: 0, text: '36 → 52' })
  assert.equal(a.guard(a.turn()), '')
  a.update({ input: 'Use the latest now' })
  await a.ask()
  assert.equal(calls.at(-2).main.at(-1).text, '36 → 52')
  assert.equal(calls.filter(Array.isArray).length, 1)
})

test('refresh a discussion once, never promote it to a handoff or answer a moving target as current', async () => {
  for (const cause of ['live', 'history', 'end', 'twice', 'intent']) {
    const { a } = setup()
    const seen = []
    let count = '36'
    if (cause !== 'history') a.turn().progress = { text: count }
    host.request = async (method, params) => {
      if (method === 'session.history')
        return {
          messages: [
            history[0],
            { role: 'assistant', text: cause === 'history' || !a.turn().running ? count : 'start' }
          ]
        }
      assert.equal(method, 'llm.oneshot')
      const ctx = JSON.parse(params.input)
      seen.push(ctx.main.at(-1).text)
      if (seen.length === 1) {
        count = '52'
        if (cause === 'end') {
          a.turn().running = false
          state.busy.set(false)
        } else if (cause !== 'history') a.turn().progress.text = count
      } else if (cause === 'twice') a.turn().progress.text = '70'
      const action = cause === 'intent' && seen.length > 1 ? 'steer' : 'discuss'
      return { text: JSON.stringify({ action, text: seen.at(-1) }) }
    }
    a.update({ input: '现在主聊最新的数字是多少？' })
    await a.ask()
    assert.deepEqual(seen, ['36', '52'], cause)
    assert.equal(a.state.get().receipts.length, 0)
    if (['twice', 'intent'].includes(cause)) assert.ok(a.state.get().issue)
    else assert.equal(a.state.get().messages.at(-1).text, '52')
  }
})

test('equivalent session info keeps a decision valid but material changes invalidate it', async (t) => {
  const { room, info } = portal(t)
  const a = room.current()
  for (const patch of [
    {},
    { queue_held: true },
    { pending: [{ status: 'queued' }] },
    { model: 'other' },
    { execution_generation: 8 }
  ]) {
    info()
    const calls = agent()
    const request = host.request
    host.request = async (method, params) => {
      const result = await request(method, params)
      if (method === 'llm.oneshot') info(patch)
      return result
    }
    a.update({ input: 'Apply the change now', receipts: [] })
    await a.ask()
    assert.equal(calls.filter(Array.isArray).length, Object.keys(patch).length ? 0 : 1)
  }
})

test('single-tab review must carry applicable fixed quantities and units without reviving older limits', async () => {
  for (const [task, question, draft, allowed] of [
    ['保留安全库存 9 件', '只冻结 C 区', '冻结 C，其他规则不变', false],
    ['保留安全库存 9 件', '只冻结 C 区', '冻结 C，保留安全库存 19 件', false],
    ['保留安全库存 9 件', '只冻结 C 区', '冻结 C，保留安全库存 9 件', true],
    ['保留安全库存 9 件', '安全库存改为 3 件', '安全库存改为 3 件', true],
    ['延迟不超过 40ms', '延迟优先', '优先延迟，仍不超过 40 秒', false],
    ['延迟不超过 40ms', '延迟优先', '优先延迟，仍不超过 40 毫秒', true],
    ['At most 2.5 GB', 'Use the new region', 'Use the new region with at most 2.5 GB', true],
    ['At most 2.5 GB', 'Use the new region', 'Use 12.5 GB', false]
  ]) {
    const { a } = setup()
    const calls = agent()
    const request = host.request
    host.request = async (method, p) => {
      if (method === 'session.history')
        return {
          messages: [
            { role: 'user', text: '原任务上限 88 件' },
            { role: 'user', text: task },
            ...Array.from({ length: 8 }, (_, i) => ({ role: 'assistant', text: 'step ' + i }))
          ]
        }
      const result = await request(method, p)
      if (method === 'llm.oneshot') return { text: JSON.stringify({ action: 'steer', text: draft }) }
      return result
    }
    a.update({ input: question })
    await a.ask()
    assert.equal(calls[0].currentRequest, task)
    assert.equal(calls.filter(Array.isArray).length, Number(allowed), draft)
    if (!allowed) assert.equal(a.state.get().issue, 'limit')
  }
})

test('only accepted assignments are visible to siblings on this execution and connection', async () => {
  const { a } = setup()
  const b = a.room.add()
  delivery()
  a.update({ draft: 'East = 17', messages: [{ role: 'user', text: 'never copy this' }] })
  await a.send(a.state.get().version, a.turn(), 'east')
  const calls = agent('discuss')
  b.update({ input: 'what changed?' })
  await b.ask()
  assert.deepEqual(calls[0].acceptedFields, ['East = 17'])
  assert.ok(!JSON.stringify(calls).includes('never copy this'))
  b.turn().generation++
  b.update({ input: 'and now?' })
  await b.ask()
  assert.equal(calls[1].acceptedFields, undefined)
})

test('the last reply and evidence refer to one observation, never an invented baseline', async () => {
  const { a } = setup()
  a.turn().running = false
  state.busy.set(false)
  a.update({ receipts: [{ status: 'accepted', generation: 7, text: 'change the scope' }] })
  a.update({ input: 'was it applied?', result: { evidence: 'matched', reply: 'visible' } })
  const calls = agent('discuss')
  await a.ask()
  assert.equal(calls[0].main.at(-1).sameAsSteerResult, true)
  a.turn().generation++
  a.update({ input: 'and now?' })
  await a.ask()
  assert.equal(calls[1].main.at(-1).sameAsSteerResult, undefined)
})

test('a blocked private result label can be regenerated privately, without replaying the reply', async () => {
  for (const next of ['discuss', 'steer', 'cancel']) {
    const { a } = setup()
    const blocked = 'Result token: RIVER-41'
    const calls = []
    host.request = async (method, p) => {
      if (method === 'session.history') return { messages: history }
      calls.push([method, p])
      const reply = calls.length === 1 ? { action: 'discuss', text: blocked } : { action: next, text: 'Result ID: RIVER-41' }
      return { text: JSON.stringify(reply) }
    }
    a.update({ input: 'Check the calculation privately.' })
    await a.ask()
    assert.deepEqual(calls.map(([method]) => method), ['llm.oneshot', 'llm.oneshot'])
    assert.equal(calls[0][1].input, calls[1][1].input)
    assert.doesNotMatch(JSON.stringify(calls[1]), /RIVER-41/)
    assert.doesNotMatch(JSON.stringify(a.state.get()), /Result token:/)
    if (next === 'discuss') assert.equal(a.state.get().messages.at(-1).text, 'Result ID: RIVER-41')
    else assert.equal(a.state.get().input, 'Check the calculation privately.')
  }
})

test('distinguish empty, invalid, protected and failed RPC replies without exposing raw errors', async () => {
  for (const [reply, issue, count] of [
    ['', 'emptyReply', 2],
    [null, 'rpcError', 2],
    [false, 'rpcError', 1],
    ['{"action":"steer","text":"incomplete', 'invalidReply', 2],
    ['{"action":"discuss","text":"broken', 'invalidReply', 2],
    ['{"action":"steer","text":"token=private"}', 'protectedReply', 1],
    ['{"action":"discuss","text":"token=private"}', 'protectedReply', 2],
    ['{"action":"steer"}', 'invalidReply', 1],
    ['{"action":"steer","text":"ok","extra":true}', 'invalidReply', 1]
  ]) {
    const { a } = setup()
    const calls = []
    host.request = async (method) => {
      if (method === 'session.history') return { messages: history }
      calls.push(method)
      if (reply === null) throw Error('timeout token=private')
      if (reply === false) throw Error('permission_denied')
      return { text: reply }
    }
    a.update({ input: 'Check it.' })
    await a.ask()
    assert.equal(a.state.get().issue, issue)
    assert.equal(a.state.get().input, 'Check it.')
    assert.doesNotMatch(JSON.stringify(a.state.get()), /token=private/)
    assert.deepEqual(calls, Array(count).fill('llm.oneshot'))
  }
})

test('one transient failure during a recount still needs two fresh decisions and only one delivery', async () => {
  for (const failure of ['empty', 'timeout', 'repeated', 'cancel', 'drift']) {
    const { a, turns } = setup()
    const turn = [...turns.get().values()][0]
    turn.progress = { text: '36' }
    const calls = agent()
    const original = host.request
    const reads = []
    host.request = async (method, params) => {
      if (method === 'llm.oneshot') {
        const packet = JSON.parse(params.input)
        reads.push([packet.main.at(-1).text, packet.review])
        if (reads.length === 2) turn.progress = { text: '52' }
        if (reads.length === 3 || (failure === 'repeated' && reads.length === 4)) {
          if (failure === 'cancel') a.update({ pending: null })
          if (failure === 'drift') turn.progress = { text: '70' }
          if (failure === 'timeout') throw Error('timeout')
          return { text: '' }
        }
      }
      return original(method, params)
    }
    a.update({ input: 'Apply the second option.' })
    await a.ask()
    const delivered = ['empty', 'timeout'].includes(failure)
    assert.equal(calls.filter(Array.isArray).length, Number(delivered), failure)
    assert.equal(reads.length, delivered ? 5 : failure === 'repeated' ? 4 : 3)
    if (delivered) assert.deepEqual(reads.slice(-2), [['52', false], ['52', true]])
  }
})

test('only a standalone public result matching both main and the observed tool may be relabeled', async () => {
  for (const [line, ok, evidence = 'matched', generation = 7, action = 'discuss'] of [
    ['Result token: RIVER-41', true],
    ['**Result token:** `RIVER-41`', true],
    ['Result token: RIVER-42', false],
    ['Result token: RIVER-41-extra', false],
    ['Result token: RIVER-41\npassword: private', false],
    ['Result token: RIVER-41', false, 'replied'],
    ['Result token: RIVER-41', false, 'matched', 6],
    ['Result token: RIVER-41', false, 'matched', 7, 'start'],
    ['Access token: RIVER-41', false],
    ['Result token: RIVER-41 private', false]
  ]) {
    const { a } = setup()
    a.turn().running = false
    state.busy.set(false)
    a.update({ receipts: [{ status: 'accepted', generation, text: 'Change the reserve' }] })
    a.update({ input: 'Check the outcome.', result: { evidence, reply: 'RIVER-41' } })
    const calls = []
    host.request = async method => {
      if (method === 'session.history') return { messages: [history[0], { role: 'assistant', text: 'RIVER-41' }] }
      calls.push(method)
      return {text:JSON.stringify({ action, text: 'YES\n' + line })}
    }
    await a.ask()
    assert.ok(calls.every(method => method === 'llm.oneshot'))
    if (ok) {
      assert.equal(a.state.get().messages.at(-1)?.text, 'YES\nResult ID: RIVER-41')
      assert.equal(calls.length, 1)
    } else {
      assert.equal(a.state.get().issue, 'protectedReply')
      assert.deepEqual(a.state.get().messages, [])
    }
  }
})

test('a broken steer never authorizes delivery and a fresh proposal needs an independent review', async () => {
  for (const variant of ['ok','review','mismatch','protected','extra','cancel','twice','late']) {
    const {a} = setup()
    const sent = agent()
    const request = host.request
    const packets = []
    host.request = async (method,p) => {
      if (method === 'llm.oneshot') {
        packets.push(p)
        if (packets.length === (variant === 'review' ? 2 : 1) || variant === 'twice') {
          if (variant === 'cancel') a.update({ pending:null })
          if (variant === 'late') a.turn().progress = {text:'recount'}
          if (variant === 'extra') return {text:'{"action":"steer","text":"bad","extra":true}'}
          if (variant === 'protected') return {text:'{"action":"steer","text":"token=private'}
          return {text:'{"action":"steer","text":"broken "quoted" value"}'}
        }
        if (variant === 'mismatch') return {text:'{"action":"queue","text":"wrong action"}'}
      }
      return request(method,p)
    }
    a.update({input:'Apply the change now'})
    await a.ask()
    const ok = variant === 'ok' || variant === 'review'
    assert.deepEqual(sent.filter(Array.isArray).map(c => c[0]),ok ? ['session.steer'] : [],variant)
    assert.equal(packets.length,ok ? 3 : ['mismatch','twice'].includes(variant) ? 2 : 1, variant)
    assert.doesNotMatch(JSON.stringify([a.state.get(),packets,sent]),/broken|quoted|token=private/)
    if (ok) {
      assert.deepEqual(sent.slice(0,2).map(c=>c.review),[false,true])
      assert.equal(sent[2][1].text, '[Side Chat] final')
    }
  }
})
