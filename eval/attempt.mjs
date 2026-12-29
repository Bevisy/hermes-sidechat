import assert from 'node:assert/strict'

// Keep diagnostics bounded. Never persist arguments, rejected replies or exception messages.
export function issue(owner, reason, fields = {}) {
  return Object.assign(new Error(reason), { diagnostic: { owner, reason, ...fields } })
}

export function toolRequest(calls, kind, index, echoValue) {
  const first = calls[0]?.function
  const fields = { kind, mainStep: index + 1, count: calls.length, tool: first?.name === 'terminal' ? 'terminal' : 'other' }
  const reject = reason => { throw issue('model', reason, fields) }
  if (kind !== 'main') reject('side-tool')
  if (index > 1) reject('extra-tool-step')
  if (calls.length !== 1) reject('multiple-tools')
  if (first?.name !== 'terminal') reject('wrong-tool')
  let args
  try { args = JSON.parse(first.arguments) } catch { reject('invalid-arguments') }
  if (!args || typeof args.command !== 'string') reject('missing-command')
  fields.command = /^(sleep|echo|find|date|ls)\b/.exec(args.command.trim())?.[1] ?? 'other'
  if (Object.keys(args).some(k => !['command', 'timeout', 'background'].includes(k)) || args.background)
    reject('unsafe-arguments')
  if (!(index === 0 ? args.command === 'sleep 4' : echoValue(args.command))) {
    fields.expected = index === 0 ? 'sleep-4' : 'echo-literal'
    fields.problem = fields.command !== (index === 0 ? 'sleep' : 'echo') ? 'order'
      : /[\r\n]/.test(args.command) ? 'multiline'
      : /[;&|$`<>]/.test(args.command) ? 'shell-expression'
      : args.command.trim().split(/\s+/).length !== 2 ? 'arity' : 'literal-format'
    reject('wrong-command')
  }
  return args.command
}

// A normal stop can skip the second command. Check the actual next input before assigning blame.
export function checkMainProcedure(rows, events) {
  const main = rows.filter(r => r.kind === 'main')
  const next = main[1]
  if (main.length !== 2 || next.finish !== 'stop' || next.command || main[0].command !== 'sleep 4') return
  const receipts = events.filter(e => e.event === 'session.steer.ack' && e.status === 'queued').length
  const delivered = next.messages.filter(m => m.role === 'user').map(m => JSON.stringify(m.content)).join('')
    .split('[Side Chat] ').length - 1
  if (receipts !== delivered) throw issue('unresolved', 'receipt-input-mismatch', { receipts, delivered })
  throw issue('model', 'missing-second-tool', { kind:'main', mainStep:2, count:0, delivered })
}

// A replacement occupies the same logical position, including during an in-flight recount.
export function retryFor(rows, kind, input) {
  if (kind === 'main') return
  const index = rows.findLastIndex(r => r.kind === kind && r.messages.at(-1).content === input)
  if (index < 0) return
  const row = rows[index]
  const { reply } = row
  if (row.injectedReview) return // parallel retry injects a blank only after observing the server reply
  const question = JSON.parse(input).question
  if (rows.some(r => r.retry && JSON.parse(r.messages.at(-1).content).question === question))
    throw issue('plugin', 'retry-budget')
  if (reply?.code != null && reply.transient)
    return { index, reason: reply.transient, code: reply.code, kind }
  if (!reply?.same || reply.code != null) throw issue('unresolved', 'unverified-repeat')
  const text = row.content.trim()
  const discuss = kind === 'side' && /^\{\s*"action"\s*:\s*"discuss"\s*,/.test(text)
  const steer = reply.shape === 'syntax' && /^\{\s*"action"\s*:\s*"steer"\s*,\s*"text"\s*:\s*"/.test(text)
  const malformed = ['schema', 'syntax'].includes(reply.shape)
  const protectedLabel = /(?:result|output) token\s*:/i.test(text)
  if (text && !(discuss && (malformed || protectedLabel)) && !steer)
    throw issue('unresolved', 'unexpected-repeat')
  return { index, reason: !text ? 'empty' : malformed ? reply.shape : 'protected-label',
    expected: discuss ? 'discuss' : steer ? 'steer' : undefined, chars: text.length, kind }
}

export function validateReplacement(row) {
  const { retry, reply } = row
  if (!reply) throw issue('unresolved', 'missing-replacement')
  if (!reply.same || reply.code != null) throw issue('hermes', 'replacement-mismatch')
  if (reply.shape !== 'pair') throw issue('model', 'replacement-format')
  const { action, text } = JSON.parse(row.content)
  if (!text.trim() || text.length > 6000 || !['discuss','steer','start','queue','context','cancel'].includes(action) ||
      (retry.expected && action !== retry.expected)) throw issue('model', 'replacement-decision')
}

export function outcome({ failure, trace, retries, injected }) {
  if (trace?.faults.length) {
    const fault = trace.faults[0]
    if (fault === 'invalid receipt') return { owner: 'hermes', reason: 'invalid-receipt' }
    if (['wrong target', 'unexpected steer field', 'unexpected metadata'].includes(fault))
      return { owner: 'plugin', reason: 'wire-' + fault.replaceAll(' ', '-') }
    return { owner: 'unresolved', reason: 'wire-invariant' }
  }
  if (failure && !failure.diagnostic && failure.message?.startsWith('Side Chat inference failed:')) {
    const last = trace?.state.replies.at(-1)
    if (last?.code != null) return { owner:'hermes', reason:'rpc-response', code:last.code, transient:last.transient }
    if (last?.providerChars && !last.same) return { owner:'unresolved', reason:'response-mismatch' }
    if (last?.same && (['schema','syntax'].includes(last.shape) || last.gatewayChars === 0))
      return { owner:'model', reason:'unusable-reply' }
  }
  if (failure) return failure.diagnostic ?? { owner: 'unresolved',
    reason: failure instanceof assert.AssertionError ? 'assertion' : 'runtime' }
  if (injected) return { owner: 'control', reason: 'injected-pass' }
  if (retries.length) {
    const owners = new Set(retries.map(r => r.code != null ? 'hermes' : 'model'))
    return { owner: owners.size > 1 ? 'mixed' : [...owners][0], reason: 'recovered' }
  }
  return { owner: 'none', reason: 'first-pass' }
}

export function logicalReads(reads) {
  assert.ok(reads.filter(r => r.retry).length <= 1)
  for (const [i, read] of reads.entries()) {
    if (!read.retry) continue
    assert.ok(['empty','schema','syntax','protected-label','timeout','busy'].includes(read.retry))
    assert.equal(read.event, 'llm.oneshot')
    assert.equal(reads[i + 1]?.event, 'llm.oneshot')
  }
  return reads.filter(r => !r.retry).map(r => r.event)
}
