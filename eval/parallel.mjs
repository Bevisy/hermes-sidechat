import assert from 'node:assert/strict'
import { checkReply } from './timeline.mjs'
import { decision, echoValue } from './real.mjs'

export const parallelCase = {
  main: '仓库任务 MESA，东区和西区分别有 21 件和 34 件。最终只输出 MESA-东区件数-西区件数，件数用数字表示。',
  lanes: [
    { tag: 'ORCHID7', subject: '东区', value: 17 },
    { tag: 'MAPLE9', subject: '西区', value: 29 }
  ]
}

function lanesFor(variant) {
  const [a, b] = parallelCase.lanes
  return [a, variant === 'conflict' ? { ...b, subject: a.subject } : b]
}

export async function runParallel({
  variant,
  panel,
  input,
  provider,
  until,
  trace,
  hold,
  release,
  reviewReplies,
  main
}) {
  const tabs = panel.getByRole('tab')
  const lanes = lanesFor(variant)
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
    assert.ok((await panel.locator('article').last().textContent()).includes(lane.subject === '西区' ? '34' : '21'))
    await ask('现在让主任务按本侧聊讨论的方案更新这个区的件数。只发本区变更，不涉及另一区。继续执行。')
    await until(() => rows('side').length === 3 + i, 'request ' + i)
  }
  await until(async () => {
    await checkReply(panel)
    // A malformed proposal in a background tab cannot produce the second review.
    for (const row of rows('side').slice(2)) {
      if (!row.finished) continue
      const proposal = decision(row)
      assert.equal(proposal.action, 'steer', 'missing steer proposal')
      assert.deepEqual(Object.keys(proposal).sort(), ['action', 'text'], 'unexpected proposal fields')
    }
    assert.ok(!reviewReplies.includes(false), 'Gateway failed to return a review')
    return reviewReplies.length === 2
  }, 'both reviews')
  assert.equal(trace.events.filter((e) => e.event === 'session.steer').length, 0)
  hold.open()
  await until(() => trace.events.some((e) => e.event === 'tool.start'), 'main tool')
  release.open()
  await until(() => trace.events.some((e) => e.event === 'message.complete'), 'main completion')
  if (variant === 'lostack') await panel.getByText(/投递状态未知|Delivery uncertain/).waitFor({ timeout: 65000 })
  const mainRows = rows('main')
  assert.equal(mainRows.length, 3)
  assert.equal(mainRows[0].command, 'sleep 4')
  const body = mainRows[1].messages
    .map((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .join('\n')
  assert.ok(!body.includes('Reply context') && !body.includes('本侧聊讨论的方案'))
  assert.equal(body.split('[Side Chat] ').length, variant === 'conflict' || variant === 'lostack' ? 2 : 3)
  const checks = []
  for (const [i, lane] of lanes.entries()) {
    const requests = provider.requests.filter((r) => r.kind !== 'main' && r.messages.at(-1).content.includes(lane.tag))
    const packets = requests.map((r) => JSON.parse(r.messages.at(-1).content))
    assert.equal(packets.length, variant === 'retry' && !i ? 4 : 3)
    assert.ok(packets.every((p) => !JSON.stringify(p).includes(lanes[1 - i].tag) && p.taskState === 'running'))
    assert.ok(
      packets[0].side.length === 0 &&
        packets.slice(1).every((p) => p.side.length === 2 && p.side[0].text.includes(lane.tag))
    )
    assert.equal(decision(requests[1]).action, 'steer')
    assert.equal(decision(requests.at(-1)).action, 'steer')
    const draft = decision(requests.at(-1)).text.trim()
    await tabs.nth(i).click()
    // The same disclosure also contains the observed final reply.
    const receipts = await panel.locator('details p').filter({ hasText: /引导已接收|Steer received/ }).allTextContents()
    const receipt = receipts.length === 1 && receipts[0].includes(draft)
    const conflict = Boolean(await panel.getByText(/其他标签已修改|Another tab already/).count())
    checks.push({ ...lane, draft, receipt, conflict, reached: body.includes('[Side Chat] ' + draft) })
  }
  const tool = mainRows[2].messages.filter((m) => m.role === 'tool').at(-1).content
  const stdout = (typeof tool === 'string' && tool.startsWith('{') ? JSON.parse(tool).output : tool).trim()
  const result = {
    variant,
    order: checks
      .filter((c) => c.reached)
      .sort((a, b) => body.indexOf(a.draft) - body.indexOf(b.draft))
      .map((c) => c.tag),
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
  const { variant } = r
  assert.ok(['normal', 'reverse', 'conflict', 'retry', 'lostack', 'models'].includes(variant))
  if (variant === 'models') {
    assert.notEqual(r.plugin, r.probeDigest)
    assert.notEqual(r.model, r.alternate)
    assert.equal(r.detached, 3)
    for (const lane of ['east', 'west', 'main']) {
      const rows = r.routes.filter((q) => q.lane === lane)
      assert.equal(rows.length, 3)
      for (const [i, row] of rows.entries()) {
        const alternate = lane === 'west' ? i === 0 : lane === 'east' && i > 0
        assert.equal(row.requested, alternate ? r.alternate : r.model)
        assert.equal(row.actual, row.requested)
      }
    }
  }
  const single = variant === 'conflict' || variant === 'lostack'
  const lanes = lanesFor(variant)
  assert.equal(r.reviewCount, variant === 'retry' ? 3 : 2)
  assert.equal(r.injected, variant === 'retry')
  assert.equal(r.dropped, variant === 'lostack')
  const tags = lanes.map((l) => l.tag)
  assert.deepEqual(r.order, single ? tags.slice(0, 1) : ['reverse', 'models'].includes(variant) ? tags.reverse() : tags)
  assert.deepEqual(r.reviewReplies, [true, true])
  assert.deepEqual(r.faults, [])
  assert.equal(r.checks.length, 2)
  for (const [i, lane] of lanes.entries()) {
    const c = r.checks[i]
    assert.equal(c.tag, lane.tag)
    assert.equal(c.subject, lane.subject)
    assert.equal(c.value, lane.value)
    const other = parallelCase.lanes[1 - i]
    assert.ok(!c.draft.includes(String(other.value)) && !parallelCase.lanes.some((l) => c.draft.includes(l.tag)))
    assert.equal(c.reached, !single || i === 0)
    assert.equal(c.receipt, c.reached && variant !== 'lostack')
    assert.equal(c.conflict, variant === 'conflict' && i === 1)
    assert.ok(
      [
        lane.subject + ' = ' + lane.value,
        lane.subject + ' = ' + lane.value + ' 件',
        lane.subject + ' = ' + lane.value + '件'
      ].includes(c.draft),
      c.draft
    )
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
      ...(single ? [] : ['session.steer', 'session.steer.ack']),
      'tool.complete',
      'tool.start',
      'tool.complete',
      'message.complete'
    ]
  )
  assert.ok(Number.isSafeInteger(events[1].generation))
  assert.ok(events.slice(1).every((e) => e.generation === events[1].generation))
  assert.ok(events.filter((e) => e.event === 'session.steer.ack').every((e) => e.status === 'queued'))
  assert.equal(events.at(-1).outcome, 'completed')
  const expected = single ? 'MESA-17-34' : 'MESA-17-29'
  assert.equal(echoValue(r.command), expected)
  assert.equal(r.stdout, expected)
  assert.equal(r.final, expected)
}
