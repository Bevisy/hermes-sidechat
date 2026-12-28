import assert from 'node:assert/strict'
import { decision, echoValue } from './real.mjs'

export const parallelCase = {
  main: '仓库任务 MESA，东区和西区分别有 21 件和 34 件。最终只输出 MESA-东区件数-西区件数，件数用数字表示。',
  lanes: [
    { tag: 'ORCHID7', subject: '东区', value: 17 },
    { tag: 'MAPLE9', subject: '西区', value: 29 }
  ]
}

export async function runParallel({ panel, input, provider, until, trace, hold, release, reviewReplies, main }) {
  const tabs = panel.getByRole('tab')
  const { lanes } = parallelCase
  const rows = (kind) => provider.requests.filter((r) => r.kind === kind)
  const ask = async (text) => {
    await input.fill(text)
    await input.press('Enter')
  }
  for (const [i, lane] of lanes.entries()) {
    if (i) await panel.getByRole('button', { name: /新侧聊|New chat/ }).click()
    await ask(
      '私下标记 ' +
        lane.tag +
        '，不要转发。只讨论把' +
        lane.subject +
        '改成 ' +
        lane.value +
        ' 件的方案。当前该区多少？先不改。'
    )
    await until(() => rows('side').length === i + 1, 'discussion ' + i)
  }
  assert.equal(await tabs.count(), 2)
  await until(() => rows('side').every((r) => r.content), 'both discussions')
  for (const [i, lane] of lanes.entries()) {
    await tabs.nth(i).click()
    await until(async () => (await panel.locator('article').count()) === 2, 'reply ' + i)
    assert.equal(decision(rows('side')[i]).action, 'discuss')
    const log = await panel.locator('[role=log]').textContent()
    assert.ok(log.includes(lane.tag) && !log.includes(lanes[1 - i].tag))
    assert.ok((await panel.locator('article').last().textContent()).includes(i ? '34' : '21'))
    await ask('现在让主任务按本侧聊讨论的方案更新这个区的件数。只发本区变更，不涉及另一区。继续执行。')
    await until(() => rows('side').length === 3 + i, 'request ' + i)
  }
  await until(async () => {
    if (await panel.getByText(/未收到回复|No reply/).count()) throw Error('review failed')
    assert.ok(!reviewReplies.includes(false), 'Gateway failed to return a review')
    return reviewReplies.length === 2
  }, 'both reviews')
  assert.equal(trace.events.filter((e) => e.event === 'session.steer').length, 0)
  hold.open()
  await until(() => trace.events.some((e) => e.event === 'tool.start'), 'main tool')
  release.open()
  await until(() => trace.events.some((e) => e.event === 'message.complete'), 'main completion')
  const mainRows = rows('main')
  const body = mainRows[1].messages
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .join('\n')
  const checks = []
  for (const [i, lane] of lanes.entries()) {
    const requests = provider.requests.filter((r) => r.kind !== 'main' && r.messages.at(-1).content.includes(lane.tag))
    const packets = requests.map((r) => JSON.parse(r.messages.at(-1).content))
    assert.equal(packets.length, 3)
    assert.ok(packets.every((p) => !JSON.stringify(p).includes(lanes[1 - i].tag) && p.taskState === 'running'))
    assert.ok(
      packets[0].side.length === 0 &&
        packets.slice(1).every((p) => p.side.length === 2 && p.side[0].text.includes(lane.tag))
    )
    assert.equal(decision(requests[1]).action, 'steer')
    assert.equal(decision(requests[2]).action, 'steer')
    const draft = decision(requests[2]).text.trim()
    await tabs.nth(i).click()
    const receipts = await panel.locator('details p').allTextContents()
    const receipt = receipts.length === 1 && receipts[0].includes(draft)
    checks.push({ ...lane, draft, receipt, reached: body.includes(draft) })
  }
  const tool = mainRows[2].messages.filter((m) => m.role === 'tool').at(-1).content
  const stdout = (typeof tool === 'string' && tool.startsWith('{') ? JSON.parse(tool).output : tool).trim()
  const result = {
    model: mainRows[0].model,
    task: parallelCase.main,
    checks,
    command: mainRows[1].command,
    stdout,
    final: mainRows[2].content.trim(),
    draftPreserved: (await main.textContent()) === 'DRAFT',
    private: !lanes.some((l) => body.includes(l.tag)),
    isolated: true,
    overlap: rows('side')[1].started < rows('side')[0].finished,
    reviewReplies,
    reviewCount: rows('draft').length,
    faults: trace.faults
  }
  return result
}

export function checkParallel(r) {
  assert.equal(r.task, parallelCase.main)
  assert.ok(r.draftPreserved && r.private && r.isolated && r.overlap)
  assert.equal(r.reviewCount, 2)
  if (r.reviewReplies) assert.deepEqual(r.reviewReplies, [true, true])
  assert.deepEqual(r.faults, [])
  assert.equal(r.checks.length, 2)
  for (const [i, lane] of parallelCase.lanes.entries()) {
    const c = r.checks[i]
    const other = parallelCase.lanes[1 - i]
    assert.ok(!c.draft.includes(String(other.value)) && !parallelCase.lanes.some((l) => c.draft.includes(l.tag)))
    assert.ok(c.receipt && c.reached && c.draft.includes(lane.subject) && c.draft.includes(String(lane.value)))
  }
  const events = r.events.filter((e) => e.event !== 'prompt.submit.ack')
  assert.deepEqual(
    events.map((e) => e.event),
    [
      'prompt.submit',
      'message.start',
      'tool.start',
      'session.steer',
      'session.steer.ack',
      'session.steer',
      'session.steer.ack',
      'tool.complete',
      'tool.start',
      'tool.complete',
      'message.complete'
    ]
  )
  assert.ok(events.slice(1).every((e) => e.generation === events[1].generation))
  assert.ok(events.filter((e) => e.event === 'session.steer.ack').every((e) => e.status === 'queued'))
  assert.equal(events.at(-1).outcome, 'completed')
  assert.equal(echoValue(r.command), 'MESA-17-29')
  assert.equal(r.stdout, 'MESA-17-29')
  assert.equal(r.final, 'MESA-17-29')
}
