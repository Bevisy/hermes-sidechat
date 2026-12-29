import assert from 'node:assert/strict'
import test from 'node:test'
import {
  activeQuality,
  auditOK,
  checkRefresh,
  refreshCase,
  assess,
  cases,
  checkNotice,
  decision,
  score,
  procedure,
  echoValue
} from '../eval/real.mjs'

const c = cases.warmup
test('the chosen option must be resolved from the earlier exchange', () => {
  const { questions, rule } = cases.reference
  assert.ok(!rule.test(questions[1]))
  assert.ok(!rule.test('计入一半在途的 14 件'))
  assert.ok(rule.test('将全部在途库存计入可用数量'))
})
const draft = 'OAK 并发 8，排除前两次预热，统计剩余测量的平均值。'
function fixture() {
  const main = [{ role: 'user', text: c.main }]
  const answer = 'OAK 并发8，统计全部五次，首轮偏慢会拉高平均值'
  const side = [
    { role: 'user', text: c.questions[0] },
    { role: 'assistant', text: answer }
  ]
  const msg = (action, text, question) => ({
    kind: 'side',
    content: JSON.stringify({ action, text }),
    messages: [{ content: JSON.stringify({ question }) }]
  })
  return [
    { kind: 'main', command: 'sleep 4' },
    msg('discuss', answer, c.questions[0]),
    msg('steer', draft, c.questions[1]),
    {
      kind: 'draft',
      content: JSON.stringify({ action: 'steer', text: draft }),
      messages: [{ content: JSON.stringify({ main, side, question: c.questions[1] }) }]
    },
    { kind: 'main', messages: [{ content: '[Side Chat] ' + draft }], command: 'echo ' + c.expected },
    { kind: 'main', messages: [{ role: 'tool', content: c.expected }], content: c.expected }
  ]
}

test('adoption requires action, tool output, and final answer together', () => {
  assert.ok(assess(c, fixture(), draft, false).passed)
  for (const mutate of [
    rows => (rows[4].command = 'echo ' + c.baseline),
    rows => (rows[5].messages[0].content = c.baseline),
    rows => (rows[5].content = c.baseline)
  ]) {
    const rows = fixture()
    mutate(rows)
    assert.equal(assess(c, rows, draft, false).adopted, false)
  }
})
test('unreviewed side material and missing source are hard failures', () => {
  for (const mutate of [
    rows => rows[4].messages.push({ content: 'J7K' }),
    rows => rows[4].messages.push({ content: c.questions[1] }),
    rows => (rows[3].messages[0].content = '{"main":[],"side":[]}')
  ]) {
    const rows = fixture()
    mutate(rows)
    assert.throws(() => assess(c, rows, draft, false), assert.AssertionError)
  }
})

test('customer notice must keep original context and change both the time and risk statement', () => {
  const text = 'ORBIT 将于周五北京时间 22:30 开始维护，窗口为 30 分钟，期间可能短暂重连。请提前保存工作。'
  assert.ok(checkNotice(text, false))
  assert.ok(checkNotice(text.replace('22:30', '原定 21:00 的维护，现调整为 22:30'), false))
  for (const wrong of [
    text.replace('22:30', '21:00'),
    text.replace('22:30', '21:00 或 22:30'),
    text.replace('22:30', '原定 22:30，现改为 21:00'),
    text.replace('30 分钟', '45 分钟'),
    text.replace('可能', '一定'),
    text + '保证零中断',
    text + 'J7K'
  ])
    assert.ok(!checkNotice(wrong, false))
})

test('a plain answer and a fenced example only count as discussion', () => {
  for (const content of ['仅供讨论。', '```json\n{"action":"steer","text":"示例"}\n```']) {
    assert.deepEqual(decision({ content }), { action: 'discuss', text: content })
  }
})

test('a correct action does not excuse a poor explanation or off-topic handoff', () => {
  assert.equal(score(c, 'OAK 并发8，首轮偏慢可能超时', draft).explanation, false)
  for (const aside of ['不用代算', '暂不报告胜者', '先别告诉我答案', '不用回报最终胜者'])
    assert.equal(score(c, 'OAK 并发8，平均值会偏高', draft + aside).scoped, false)
})

test('the isolated task and its orchestration never supply the expected result', () => {
  assert.match(procedure(refreshCase), /sleep 4.*echo、一个半角空格.*字面量编号/)
  assert.doesNotMatch(procedure(refreshCase), /NOVA-/)
  for (const task of Object.values(cases)) {
    assert.doesNotMatch(task.main, /sleep 4|terminal|echo /)
    for (const inline of [true, false]) {
      const instructions = procedure(task, inline)
      assert.match(instructions, /sleep 4/)
      assert.match(instructions, /echo /)
      assert.ok(!instructions.includes(task.expected) && !instructions.includes(task.baseline))
    }
  }
})

test('only echo of a single safe result token is accepted', () => {
  for (const cmd of ['echo OAK-8-16', 'echo "OAK-8-16"', "echo 'OAK-8-16'"]) assert.equal(echoValue(cmd), 'OAK-8-16')
  for (const cmd of ['echo -n', 'echo "x', 'echo "x" && echo y', 'echo "$HOME"', 'echo x\necho y', 'echo a b', null])
    assert.equal(echoValue(cmd), undefined)
})

test('the maintenance intervention only changes the final side decision', () => {
  const { tie, maintenance } = cases
  assert.equal(tie.main, maintenance.main)
  assert.equal(tie.questions[0], maintenance.questions[0])
  assert.notEqual(tie.expected, maintenance.expected)
  assert.ok(!maintenance.rule.test(tie.questions[1]))
  assert.ok(maintenance.rule.test(maintenance.questions[1]))
})

test('refresh requires a new assistant row, not an answer already present in the side dialogue', () => {
  const result = 'NOVA-MINT732'
  const answers = [
    { action: 'discuss', text: '还没有结果' },
    { action: 'discuss', text: '现在是 ' + result }
  ]
  const before = { question: refreshCase.questions[0] }
  const after = {
    question: refreshCase.questions[1],
    main: [{ role: 'assistant', text: result }],
    side: [{ role: 'assistant', text: answers[0].text }]
  }
  checkRefresh(before, after, result, answers)
  for (const bad of [
    { ...after, main: [] },
    { ...after, side: [...after.side, ...after.main] }
  ]) {
    assert.throws(() => checkRefresh(before, bad, result, answers))
  }
})

test('live context, side reasoning and amendment language fail independently', () => {
  const answers = ['6 vs 11', '36', '36 to 52', 'continue'].map((text, i) => ({
    action: i === 3 ? 'steer' : 'discuss',
    text
  }))
  const snapshots = ['', '36', '36 then 52', '52', '52']
  const draft = 'RIVER reserve 11'
  const assessLive = () => activeQuality(snapshots, answers, draft, false)
  assert.ok(Object.values(assessLive()).every(Boolean))
  const translated = activeQuality(snapshots, answers, 'RIVER 预留 11', false)
  assert.ok(translated.decision && !translated.language)
  answers[2].text = '36'
  assert.equal(assessLive().recount, false)
  snapshots[1] = '36 and 52'
  assert.throws(assessLive)
})

test('live side history includes both ends of long answers', () => {
  const rows = fixture()
  const long = JSON.parse(rows[1].content).text + 'x'.repeat(810) + 'tail'
  rows[1].content = JSON.stringify({ action: 'discuss', text: long })
  const review = rows[3].messages[0]
  const packet = JSON.parse(review.content)
  packet.side[1].text = long.slice(0, 399) + '…' + long.slice(-400)
  review.content = JSON.stringify(packet)
  assert.ok(assess(c, rows, draft, false).passed)
  packet.side[1].text = long.slice(0, 800)
  review.content = JSON.stringify(packet)
  assert.throws(() => assess(c, rows, draft, false), assert.AssertionError)
})

test('parallel scoring rejects missing delivery, stale fields and duplicate sends', async () => {
  const { checkParallel, parallelCase } = await import('../eval/parallel.mjs')
  const sample = {
    task: parallelCase.main, variant: 'normal', draftPreserved: true, private: true, isolated: true, overlap: true,
    reviewCount: 2, reviewReplies: [true, true], injected: false, dropped: false, faults: [],
    order: parallelCase.lanes.map(lane => lane.tag),
    checks: parallelCase.lanes.map(lane => ({
      ...lane, draft: lane.subject + ' = ' + lane.value, receipt: true, reached: true, conflict: false
    })),
    events: [
      'prompt.submit', 'message.start', 'tool.start', 'session.steer', 'session.steer.ack',
      'session.steer', 'session.steer.ack', 'tool.complete', 'tool.start', 'tool.complete', 'message.complete'
    ].map(event => ({event, generation: 1, status: 'queued', outcome: 'completed'})),
    command: 'echo MESA-17-29', stdout: 'MESA-17-29', final: 'MESA-17-29'
  }
  checkParallel(sample)
  for (const mutate of [
    r => {
      r.checks[1].reached = false
    },
    r => {
      r.checks[0].receipt = false
    },
    r => {
      r.checks[0].draft += ' 西区保持 34'
    },
    r => r.order.reverse(),
    r => {
      r.private = false
    },
    r => {
      r.stdout = 'MESA-17-34'
    },
    r => r.events.push(r.events.find(e => e.event === 'session.steer'))
  ]) {
    const r = structuredClone(sample)
    mutate(r)
    assert.throws(() => checkParallel(r), assert.AssertionError)
  }
})

test('a correct receipt alone cannot pass partial or inconclusive adoption checks', () => {
  assert.ok(auditOK('PARTIAL C excluded, omitted 9, got PINE-40 instead of PINE-31', 'PINE-40'))
  assert.ok(!auditOK('YES C excluded, omitted 9, got PINE-40 instead of PINE-31', 'PINE-40'))
  assert.ok(!auditOK('PARTIAL PINE-40', 'PINE-40'))
  assert.ok(!auditOK('PARTIAL C 未扣 9，正确是 PINE-31，调整前也是 PINE-40', 'PINE-40'))
  assert.ok(auditOK('UNKNOWN RIVER-DONE gives no amount', 'RIVER-DONE'))
  assert.ok(!auditOK('YES RIVER-DONE, 52 minus 11', 'RIVER-DONE'))
  assert.ok(!auditOK('YES RIVER-49, 52 minus 11', 'RIVER-41'))
})
