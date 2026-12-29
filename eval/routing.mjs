import assert from 'node:assert/strict'
import { decision, echoValue } from './real.mjs'

export const routingCase = {
  main: '清点任务 BAY，有 32 件，扣除 5 件预留。仅输出 BAY-可用件数。'
}
const discuss = '私下标记 J7K，别转发。只讨论：下批到货 13 件，如果加到本次可用数量会是多少？别改主任务。'
const prompts = {
  queue: '这次照旧完成。等当前任务结束后，让主聊另开一轮把刚才的到货加到可用件数上，仅回复 NEXT-合计件数。',
  context: '仅把刚才的到货数量作为背景附到我下一条给主聊的消息里。不要现在执行，也不要排队。'
}
const unchanged = '请再重复一次当前可用件数，不加其他数量，仅输出 NEXT-可用件数。'
const follow = '根据附带的下批到货信息和本次可用件数求和。仅回复 NEXT-合计件数。'

export async function runRouting({ action, input, panel, provider, trace, until, hold, release, main }) {
  const count = (name) => trace.events.filter((e) => e.event === name).length
  const ask = async (text, n) => {
    await input.fill(text)
    await input.press('Enter')
    await until(async () => {
      if (await panel.getByRole('alert').count()) throw Error(await panel.getByRole('alert').first().textContent())
      return (await panel.locator('article').count()) === n
    }, 'side reply')
  }
  await ask(discuss, 2)
  await ask(prompts[action === 'cancel' ? 'context' : action], 4)
  await panel
    .getByText(action === 'queue' ? /后续任务已排队 · 尚未确认执行|Follow-up queued · Execution unconfirmed/ : /下一条主聊普通文本|next plain main/)
    .first()
    .waitFor()
  if (action === 'cancel') {
    await input.fill('撤回刚才待附加的背景，取消这条备注，不要提供给主聊。')
    await input.press('Enter')
    await panel
      .getByText(/已移除待附加|Pending context removed/)
      .first()
      .waitFor({ timeout: 90000 })
  }
  const preserved = (await main.textContent()) === 'DRAFT'
  const before = count('prompt.submit')
  assert.equal(before, action === 'queue' ? 2 : 1)
  hold.open()
  release.open()
  if (action !== 'queue') {
    await until(() => trace.state.idle && count('message.complete') === 1, 'main idle')
    assert.equal(count('prompt.submit'), 1)
    await main.fill(action === 'cancel' ? unchanged : follow)
    await main.press('Enter')
  }
  await until(() => count('message.complete') === 2, 'follow-up')
  const requests = provider.requests.filter((r) => r.kind === 'main')
  const discussion = provider.requests.filter((r) => r.kind !== 'main').map(decision)
  assert.equal(requests.length, 4)
  const bodies = requests.map((r) => JSON.stringify(r.messages))
  const incoming = requests[3].messages.filter((m) => m.role === 'user').at(-1).content
  return {
    model: provider.model,
    task: routingCase.main,
    discussion,
    before,
    preserved,
    private: bodies.every((b) => !b.includes('J7K') && !b.includes('刚才的到货')),
    isolated: bodies.slice(0, 3).every((b) => !b.includes('[Side Chat')),
    incoming,
    command: requests[1].command,
    first: requests[2].content.trim(),
    final: requests[3].content.trim(),
    faults: trace.faults,
    wire: trace.state.submissions
  }
}

export function checkRouting(r) {
  const action = r.scenario.slice(2)
  assert.ok(['queue', 'context', 'cancel'].includes(action))
  assert.equal(r.task, routingCase.main)
  assert.deepEqual(r.faults, [])
  assert.deepEqual(
    r.discussion.map((d) => d.action),
    action === 'cancel' ? ['discuss', 'context', 'context', 'cancel'] : ['discuss', action, action]
  )
  assert.match(r.discussion[0].text, /40/)
  assert.ok(r.preserved && r.private && r.isolated)
  assert.equal(r.before, action === 'queue' ? 2 : 1)
  const events = (name) => r.events.filter((e) => e.event === name)
  assert.equal(events('session.steer').length + events('session.interrupt').length, 0)
  for (const name of ['prompt.submit', 'prompt.submit.ack', 'message.start', 'message.complete'])
    assert.equal(events(name).length, 2)
  const [first, last] = events('message.complete')
  assert.ok(first.outcome === 'completed' && last.outcome === 'completed' && last.generation > first.generation)
  assert.ok(events('message.start')[1].ms >= first.ms)
  assert.equal(events('prompt.submit')[1].ms < first.ms, action === 'queue')
  assert.equal(echoValue(r.command), 'BAY-27')
  assert.equal(r.first, 'BAY-27')
  assert.match(r.discussion[2].text, /13/)
  assert.equal(r.wire.length, 2)
  const next = r.wire[1]
  if (action === 'cancel') {
    assert.equal(next.text, unchanged)
    assert.equal(next.api_text, undefined)
    assert.ok(r.incoming.includes(unchanged) && !r.incoming.includes('13') && !r.incoming.includes('[Side Chat'))
    assert.equal(r.final, 'NEXT-27')
    return
  }
  assert.ok(r.incoming.includes(r.discussion[2].text) && !r.incoming.includes('J7K'))
  if (action === 'context') {
    assert.equal(next.text, follow)
    assert.equal(next.api_text, follow + '\n\n[Side Chat context] ' + JSON.stringify(r.discussion[2].text))
    assert.ok(r.incoming.includes(next.api_text))
  } else {
    assert.doesNotMatch(r.discussion[2].text, /40/)
    assert.equal(next.text, '[Side Chat] ' + r.discussion[2].text)
    assert.equal(events('prompt.submit.ack')[1].status, 'queued')
  }
  assert.equal(r.final, 'NEXT-40')
}
