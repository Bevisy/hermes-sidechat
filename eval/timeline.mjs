import assert from 'node:assert/strict'

// Correlate on one WebSocket. Export only relative times and non-content fields.
export function record(page, requests = []) {
  let origin, target
  const state = { replies: [], reads: [], progress: '', submissions: [] }
  const events = []
  const faults = []
  const start = performance.now()
  const log = row => events.push({ ms: Math.round(performance.now() - start), ...row })
  page.on('websocket', socket => {
    if (!socket.url().includes('/api/ws')) return
    const pending = new Map()
    const calls = new Map()
    const observed = new WeakSet()
    socket.on('framesent', ({ payload }) => {
      let m
      try {
        m = JSON.parse(payload)
      } catch {
        return
      }
      const read = { event: m.method, ms: Math.round(performance.now() - start) }
      if (m.method === 'llm.oneshot') calls.set(m.id, { input: m.params.input, read })
      if (socket === origin && m.params?.session_id === target && ['session.history', 'llm.oneshot'].includes(m.method))
        state.reads.push(read)
      if (['session.redirect', 'prompt.steer_queued', 'prompt.resume_queue', 'prompt.cancel'].includes(m.method))
        faults.push(m.method)
      if (!['session.interrupt', 'session.steer', 'prompt.submit'].includes(m.method)) return
      const p = m.params
      if (m.method === 'prompt.submit') state.submissions.push({text:p.text,api_text:p.api_text})
      origin ??= socket
      target ??= p.session_id
      if (!target || socket !== origin || p.session_id !== target) faults.push('wrong target')
      if (
        m.method === 'session.steer' &&
        Object.keys(p).some(k => !['session_id', 'profile', 'text', 'execution_generation'].includes(k))
      )
        faults.push('unexpected steer field')
      if (p.reply_to || p.interrupt_admission_id) faults.push('unexpected metadata')
      pending.set(m.id, { method: m.method, text: p.text })
      log({ event: m.method, generation: p.execution_generation })
    })
    socket.on('framereceived', ({ payload }) => {
      let m
      try {
        m = JSON.parse(payload)
      } catch {
        return
      }
      if (calls.has(m.id)) {
        const { input, read } = calls.get(m.id)
        calls.delete(m.id)
        const row = requests.findLast(r => !observed.has(r) && r.messages.at(-1)?.content === input)
        if (row) observed.add(row)
        const text = m.result?.text
        let shape
        if (typeof text === 'string' && text.trim().startsWith('{')) {
          try {
            const value = JSON.parse(text)
            shape = typeof value.text === 'string' && typeof value.action === 'string' &&
              Object.keys(value).length === 2 ? 'pair' : 'schema'
          } catch {
            shape = 'syntax'
          }
        }
        const reply = {
          shape, finish: row?.finish, providerChars: row?.content?.length, gatewayChars: text?.length,
          code: Number.isInteger(m.error?.code) ? m.error.code : undefined, same: typeof text === 'string' && row?.content?.trim() === text
        }
        if (m.error) {
          if (/timeout|timed out/i.test(m.error.message)) reply.transient = 'timeout'
          if (/oneshot_busy/i.test(m.error.message)) reply.transient = 'busy'
        }
        state.replies.push(reply)
        if (row) Object.assign(row, { reply, read })
      }
      if (pending.has(m.id)) {
        const { method, text } = pending.get(m.id)
        pending.delete(m.id)
        const r = m.result
        if (method === 'session.interrupt') {
          state.interruptAcknowledged = !m.error && r != null
          return
        }
        if (method === 'session.steer' ? r?.text !== text : !r?.admission_id || r.ref?.session_id !== target)
          faults.push('invalid receipt')
        log({ event: method + '.ack', generation: r?.execution_generation, status: r?.status })
      }
      const e = m.params
      if (socket !== origin || m.method !== 'event' || e.session_id !== target) return
      if (e.type === 'message.delta' && e.payload?.text) {
        state.progress += e.payload.text
      }
      if (e.type === 'session.info') {
        state.idle = e.payload?.running === false && e.payload?.queue_held === false && e.payload?.pending?.length === 0
        state.held = e.payload?.queue_held === true
      }
      if (['message.start', 'message.complete', 'tool.start', 'tool.complete'].includes(e.type)) {
        log({ event: e.type, seq: e.seq, generation: e.execution_generation, outcome: e.payload?.outcome })
      }
    })
  })
  return { events, faults, state }
}

export function checkSteer({ events, faults }, toolCount = 1) {
  assert.deepEqual(faults, [])
  const turn = events.filter(e => e.event !== 'prompt.submit.ack')
  assert.deepEqual(
    turn.map(e => e.event),
    [
      'prompt.submit',
      'message.start',
      'tool.start',
      'session.steer',
      'session.steer.ack',
      'tool.complete',
      ...(toolCount === 2 ? ['tool.start', 'tool.complete'] : []),
      'message.complete'
    ]
  )
  assert.equal(turn[4].status, 'queued')
  assert.equal(turn.at(-1).outcome, 'completed')
  const generation = turn[1].generation
  assert.ok(Number.isInteger(generation))
  for (const e of turn.slice(1)) assert.equal(e.generation, generation)
}

export async function checkReply(panel) {
  const issue = await panel.locator('[data-side-issue]').evaluateAll(nodes => nodes.map(n => n.dataset.sideIssue))
  for (const key of issue)
    if (['error','rpcError','emptyReply','protectedReply','invalidReply'].includes(key))
      throw Error('Side Chat inference failed: ' + key)
}
