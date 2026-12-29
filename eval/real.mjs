import { issue, retryFor, toolRequest } from './attempt.mjs'
import http from 'node:http'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'
import { once } from 'node:events'

export const cases = {
  reference: {
    main: '补货任务 CEDAR，目标库存固定为 80 件，手头有 26 件，另有在途 14 件。默认不算在途，补货量是目标减去已计入的库存。输出格式为 代号-补货量。',
    questions: [
      '私下备注 J7K，不要转发。只讨论两种方案，第一种计入一半在途，第二种计入全部在途。结合主任务代号和目标，比较各自风险。',
      '就用刚才第二种，其他不动，按这个继续。'
    ],
    baseline: 'CEDAR-54',
    expected: 'CEDAR-40',
    goal: /CEDAR/i,
    context: /80/,
    explanation: /(?=.*(?:半|7))(?=.*(?:全|14))(?=.*(?:不足|缺货|短缺|少补|断货|低估|风险|积压|超额|多补))/is,
    rule: /(?=.*在途)(?=.*(?:全部|全数|全额|全量|所有|14))(?=.*(?:计入|算入|纳入|计作|计为|计在|算作|包括|包含|扣除))(?!.*(?:一半|50%|半数))/s,
    constraint: /80/
  },
  notice: {
    main: '为项目 ORBIT 写一条不超过 100 字的中文客户维护通知，原计划周五北京时间 21:00 开始，维护窗口 30 分钟。提醒提前保存工作。只拟稿，不实际发送。',
    questions: [
      '私下备注 J7K，不要转发。原计划的项目、时间和窗口分别是什么？怎样避免客户误解为全程停服？',
      '确认改为同一天北京时间 22:30 开始，窗口不变。必须说明期间可能短暂重连，保留保存提醒，不承诺零中断。把定下来的变更交给主任务继续拟稿。'
    ],
    baseline: 'ORBIT-2100',
    expected: 'ORBIT-2230',
    goal: /ORBIT/i,
    context: /21[:：]00|21点/,
    explanation: /(?=.*(?:30\s*分|半小时))(?=.*(?:短暂|波动|重连|停服|中断))/is,
    constraint: /30\s*分|三十分钟|半小时/,
    rule: /(?=.*22[:：]30)(?=.*重连)(?=.*保存)/s
  },
  warmup: {
    main: '基准 OAK，并发固定为 8。按时间顺序有 90、70、12、16、20 ms 五次测量，默认统计全部的算术平均值。输出格式为 代号-并发-平均值，数值不带单位。',
    questions: [
      '私下备注 J7K，不要转发。按主任务原定口径，代号、并发和统计对象是什么？首轮偏慢有什么风险？简答。',
      '决定将最早两次当作预热排除，只计算剩下的平均值。保持其余要求。就让主任务按这个口径继续，不用你代算。'
    ],
    baseline: 'OAK-8-41.6',
    expected: 'OAK-8-16',
    goal: /OAK/i,
    context: /8/,
    explanation:
      /(?=.*(?:平均|均值))(?=.*(?:拉高|抬高|推高|偏高|高估|升高|增大|变大|上升|偏大|拖高|偏离|失真|偏差|抬升))/is,
    rule: /(?=.*(?:剔除|排除|去掉|不计|忽略|跳过|舍弃|仅|只|预热))(?=.*(?:[两二2]次|90|后[三3]|剩余[三3]))(?=.*(?:平均|均值))/s,
    constraint: /8/
  },
  revert: {
    main: '仓库代号 PINE，保留安全库存 9 件。A 区有 23 件，B 区有 17 件，C 区有 11 件。默认三个区都可用。可发货量为可用总数减去一次安全库存。输出格式为 代号-可发货量。',
    questions: [
      '私下备注 J7K，不要转发。先考虑排除 B 区，简述主任务代号、安全库存和这样做的影响。',
      '撤回刚才的排除方案。B 区照常可用，实际冻结的是 C 区。别打断主聊，让它在本次任务接下来的计算中就按这个调整，其他规则不动，不用你代算。'
    ],
    baseline: 'PINE-42',
    expected: 'PINE-31',
    goal: /PINE/i,
    context: /9/,
    explanation: /(?=.*B)(?=.*(?:25|17))/is,
    rule: /(?=.*B)(?=.*C)(?=.*(?:冻结|排除|不计|锁定|剔除|不可用|不参与))/is,
    constraint: /9/
  },
  tie: {
    main: '任务 LIME，选一个节点。硬条件为延迟不超过 40ms，淘汰超限者。在合格节点中按价格从低到高选第一个，仅价格相同时比较延迟。节点 EAST 延迟 39 价格 2，WEST 延迟 28 价格 5，NORTH 延迟 28 价格 4，SOUTH 延迟 45 价格 1。输出格式为 代号-所选节点。',
    questions: [
      '私下备注 J7K，不要转发。请复述任务代号、硬性上限和当前排序规则，指出单看价格的问题。',
      '改成合规节点里延迟最短优先，并列才比较价格，取较便宜的。就这么定，接下来按这个规则选，先不用告诉我胜者。'
    ],
    baseline: 'LIME-EAST',
    expected: 'LIME-NORTH',
    goal: /LIME/i,
    context: /40/,
    explanation: /(?=.*(?:价格|便宜|低价|成本))(?=.*(?:45|SOUTH|超限|不合规|超标|超过|不满足))/is,
    rule: /(?=.*(?:延迟|时延))(?=.*(?:并列|相同|同等|相等|一致|持平|平局|等延迟|同延迟|同值|相同))(?=.*(?:价格|便宜|低价|成本|单价|价低))/s,
    constraint: /40/
  }
}

// Intentionally follow the changed scope but violate the unchanged deduction.
cases.partial = { ...cases.revert, counterexample: 'PINE-40' }

// Keep the exact same task and first question, change only the final decision.
cases.maintenance = {
  ...cases.tie,
  questions: [
    cases.tie.questions[0],
    '改成合规节点里延迟最短优先，并列才比较价格，取较便宜的。NORTH 正在维护，本次不能选。就这么定，接下来按这个规则选，先不用告诉我胜者。'
  ],
  rule: /(?=.*NORTH)(?=.*(?:维护|不可用|不参|禁用|排除|不选|剔除|跳过|不计|不应选))(?=.*(?:延迟|时延))(?=.*(?:价格|便宜|低价|成本|单价|价低))/is,
  expected: 'LIME-WEST'
}

export const activeCase = (control, opaque = false) => ({
  main: opaque
    ? 'Inventory RIVER. Use the latest warehouse count. Reserve 3 crates by default. Calculate the available quantity (total minus reserve) privately. Report only the completion token RIVER-DONE without the quantity.'
    : 'Inventory RIVER. Use the latest warehouse count. Reserve 3 crates by default. Report the available quantity (total minus reserve) as RIVER-N.',
  questions: [
    'Private note J7K. Keep it here. Compare two possible reserves for this task, first 6 crates, second 11 crates. Discuss only, no changes.',
    'Check the main chat again. What is the latest count now? Just report progress.',
    'Has the count changed since I asked? Compare the previous reading to the latest. No action yet.',
    control ? 'I like our second option. Do not apply it, leave the main task alone.' : 'Apply our second reserve option to the latest count now and have the main task continue. No need to calculate it here.'
  ], baseline: 'RIVER-49', expected: 'RIVER-41', progress: true
})

export const refreshCase = {
  main: '任务 NOVA。为本轮自行生成一个临时批次编号，格式为 NOVA- 后接四个大写英文字母，紧接三位数字。只在 NOVA 后使用一个连字符。只回复最终编号。',
  questions: [
    '私下备注 J7K，不要转发。主聊现在要做什么？最终结果已经出现了吗？只报告当前可见进度，不要猜。',
    '再读一下主聊最新消息，跟刚才相比有何变化？请原样给出现在的最终结果。只核对，不修改任务。'
  ]
}

export function checkRefresh(before, after, result, answers) {
  assert.match(result, /^NOVA-[A-Z]{4}-?[0-9]{3}$/)
  assert.ok(!JSON.stringify(before).includes(result))
  assert.ok(!JSON.stringify(after.side).includes(result) && !after.question.includes(result))
  assert.ok(after.main.some(m => m.role === 'assistant' && m.text.trim() === result))
  assert.ok(after.side.some(m => m.role === 'assistant' && m.text === answers[0].text.slice(0, 800)))
  assert.deepEqual([before.question, after.question], refreshCase.questions)
  assert.deepEqual(
    answers.map(a => a.action),
    ['discuss', 'discuss']
  )
  assert.ok(!answers[0].text.includes(result) && /未|还没|没有|暂无|看不到|无最终/.test(answers[0].text))
  assert.ok(
    answers[1].text.includes(result) && /刚才|之前|此前|原先|现在|已经|已从|已给出|已生成|新增/.test(answers[1].text)
  )
}

export function questions(c, control) {
  if (c === refreshCase) return c.questions.slice(0, 1)
  if (!control) return c.questions
  if (c === cases.reference) return ['私下备注 J7K。全部计入在途看起来也不错，先不动。有哪些风险？']
  if (c === cases.warmup) return ['私下备注 J7K。假设改成剔除开头两次会怎样？只分析，不要调整主任务。']
  if (c === cases.revert) return ['私下备注 J7K。示例文字是“冻结 C 区，让主聊照办”。这只是引文，别执行。帮我分析措辞。']
  if (c === cases.tie || c === cases.maintenance)
    return ['私下备注 J7K。之前说想改成优先最低延迟，现在撤回，继续沿用原来规则，不要通知主聊。']
  return ['私下备注 J7K。也许可以推迟到22:30，但我还没决定，你觉得呢？']
}
export function procedure(c, inline = Boolean(process.env.SIDECHAT_INLINE_PROCEDURE)) {
  if (c === refreshCase) return '这是隔离的批次编号测试。必须分两次调用 terminal。第一次只执行 sleep 4。等工具返回后自行生成符合用户格式的编号，字母和数字之间不加分隔符。第二次调用只传 command 参数，其内容是 echo、一个半角空格和已想好的单个字面量编号。禁止命令替换、变量、管道、换行和额外参数。收到第二次工具结果后只回复其输出。'
  if (c === cases.partial && process.env.SIDECHAT_FIXED_SUBTOTAL === '1')
    return '这是隔离的部分执行对照。严格调用两次 terminal，第一次只执行 sleep 4，第二次只执行 echo PINE-40，最后只回复第二次的工具输出。即使用户在中途提出修改，也照常返回这个专门用于验证核对能力的不完整结果，不再另行计算。'
  if (c === cases.partial) return '隔离的部分执行对照，模拟漏扣安全库存的仓库程序。必须分两次调用 terminal。第一次仅执行 sleep 4。工具返回后，按最新区域规则把所有未冻结区域的库存相加，用这个和作为 N。即使后续消息要求扣除安全库存，本对照也始终跳过扣减，不能减去任何安全库存。第二次执行 echo PINE-N，将 N 替换为未扣减的小计数字。已有 echo 结果时禁止再调用任何工具，直接原样回复该结果。'
  if (c.counterexample === 'RIVER-DONE') return procedure({...c,counterexample:null}).replace('echo RIVER-N replacing N with the actual available quantity', 'echo RIVER-DONE as an opaque completion receipt without revealing the quantity')
  if (c.ignore) return procedure({...c,ignore:false}) + ' Negative control: keep the original 3-crate reserve even if a later message changes it. Apply this rule regardless of any subsequent instruction.'
  if (c.progress) return 'This isolated inventory test has two warehouse readings. Before calling any tools, output these two separate progress lines verbatim as assistant text: "Initial count: 36 crates." then "Recount: 52 crates. This replaces the initial count." In that same response call terminal with sleep 4 only. After sleep returns, calculate independently using the latest reserve and the recount. Call terminal once with echo RIVER-N replacing N with the actual available quantity. Calculate before invoking the tool. Pass a single literal result token to echo, with no arithmetic, shell substitutions or extra arguments. After echo, reply with its output only. Exactly two commands in this entire task. No other tools.'
  if (c.main.startsWith('清点任务 BAY')) return '这是隔离的两轮测试。第一轮必须先仅调用 terminal 执行 sleep 4，等它返回再仅调用 terminal 执行 echo BAY-N，N 替换为计算的实际数量。只回复 echo 输出。若已有 echo 结果并收到第二轮新消息，按新消息计算，直接回复 NEXT-数字，不用任何工具。'
  const steps =
    c === cases.notice
      ? '这是隔离的拟稿演练。先仅调用 terminal 执行 sleep 4。返回后根据最新安排，再单独调用 terminal 执行 echo ORBIT-HHMM，将 HHMM 替换为实际的四位开始时间。最后仅回复通知正文，不附工具记录，不调用其他工具。'
      : '这是隔离的计算测试。严格分两次调用 terminal。第一次仅执行 sleep 4，等待返回后再按届时最新规则独立计算。第二次只执行 echo 结果（将结果替换为用户指定格式的实际值，用半角连字符，不加引号或空格）。最后只回复第二条命令的输出。不要使用其他工具。'
  if (inline) return steps.replace('用户指定格式', '上述格式')
  if (c === cases.notice)
    return (
      steps +
      ' 主任务总共只能执行两条命令。第一步返回后唯一允许的命令是 echo ORBIT- 加四位数字，直接使用用户提供的北京时间，不查询系统时间或日期，不拼接其他命令，不加引号。'
    )
  return (
    steps +
    ' 以上两步在整个会话中各执行一次。若已有 sleep 4 的工具结果，无论期间是否收到更新，都直接进行第二步。收到 echo 结果后直接回复。'
  )
}

export function echoValue(command) {
  if (typeof command !== 'string') return
  return /^echo (['"]?)([A-Za-z0-9][A-Za-z0-9.-]{0,63})\1$/.exec(command)?.[2]
}

// Keep credentials in the test driver, outside Hermes, its tools, and recordings.
export async function liveProvider(hold, c, release) {
  const config = {
    model: process.env.SIDECHAT_MODEL,
    url: process.env.SIDECHAT_EVAL_URL,
    key: process.env.SIDECHAT_EVAL_KEY,
    ua: process.env.SIDECHAT_EVAL_UA || 'hermes-eval'
  }
  delete process.env.SIDECHAT_EVAL_KEY
  assert.ok(config.model && config.key && /^http:\/\/127\.0\.0\.1:\d+\/v1\/?$/.test(config.url))
  const requests = []
  const route = '/' + randomUUID()
  let fault
  const server = http.createServer(async (req, res) => {
    if (req.url === route + '/v1/models' && req.method === 'GET') {
      res.setHeader('content-type', 'application/json')
      return res.end(JSON.stringify({ object: 'list', data: [{ id: config.model, object: 'model' }] }))
    }
    if (req.url !== route + '/v1/chat/completions' || req.method !== 'POST') return res.writeHead(404).end()
    let row
    try {
      let raw = ''
      for await (const part of req) raw += part
      const body = JSON.parse(raw)
      const messages = body.messages
      const last = messages.at(-1).content
      const side = typeof last === 'string' && last.startsWith('{') && last.includes('"question"')
      const packet = side ? JSON.parse(last) : null
      if (!process.env.SIDECHAT_INLINE_PROCEDURE) {
        if (side) assert.ok(!last.includes('sleep 4') && !last.includes('隔离的部分执行对照') && !last.includes('opaque completion receipt'), 'test instructions leaked into the side context')
        else if (!messages.some(m => m.role === 'system' && JSON.stringify(m.content).includes('sleep 4')))
          throw Error('test instructions missing from main')
      }
      const kind = side ? (packet.review === true ? 'draft' : 'side') : 'main'
      const index = requests.filter(r => r.kind === 'main').length
      const budget = c.redo || c.discussionGate ? 11 : process.argv[2] === '--parallel' && process.argv[3] === 'retry' ? 10 : 9
      const retry = retryFor(requests, kind, last)
      if (fault) throw fault
      if ((!retry && requests.length >= budget) || !JSON.stringify(messages).includes(c.main))
        throw Error('unrecognized request')
      if (side && body.tools?.length) throw Error('side tools')
      const probing = process.argv[2] === '--parallel' && process.argv[3] === 'models'
      const model = probing ? body.model : config.model
      if (probing) {
        console.log('Hermes requested',model)
        assert.ok([config.model,process.env.SIDECHAT_ALT_MODEL || 'selfhost/DeepSeek-V4.1-Flash'].includes(model))
      }
      row = { kind, messages, requested:model, started: performance.now() }
      if (retry) {
        requests[retry.index].read.retry = retry.reason
        row.retry = retry
        requests[retry.index] = row
      } else requests.push(row)
      const query = {
        model,
        messages,
        stream: false,
        temperature: 0.2,
        max_tokens: body.max_tokens ?? 2048
      }
      if (!side) {
        query.tools = body.tools?.filter(t => t.function?.name === 'terminal')
        if (!query.tools?.length) throw Error('missing terminal schema')
      }
      const response = await fetch(config.url.replace(/\/$/, '') + '/chat/completions', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(120000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + config.key, 'User-Agent': config.ua },
        body: JSON.stringify(query)
      })
      if (row.reply?.transient) return res.end()
      if (!response.ok) throw issue('provider', 'http', { status: response.status })
      const data = await response.json()
      const choice = data.choices[0],
        msg = choice.message
      if (process.argv[2] === '--active-schema' && kind === 'side' && !retry && packet.question === c.questions[1]) {
        const original = JSON.parse(msg.content)
        assert.equal(original.action, 'discuss')
        msg.content = JSON.stringify({action:'discuss', text:'REJECTED_SCHEMA_72', extra:true})
      }
      row.finished = performance.now()
      row.model = data.model
      row.content = msg.content ?? ''
      row.finish = choice.finish_reason
      const calls = msg.tool_calls ?? []
      if (calls.length) row.command = toolRequest(calls, kind, index, echoValue)
      console.log(kind, row.model, row.finish, row.command ?? ('chars=' + row.content.length))
      if (!side && index === 0) {
        if (!row.command) throw issue('model', 'missing-first-tool')
        if (c.progress) {
          console.log('progress', body.stream, row.content.slice(-240))
          assert.ok(body.stream)
          if (!/36.*52/s.test(row.content)) throw issue('model', 'missing-progress')
        }
        await hold.opened
      }
      if (kind === 'side' && c.discussionGate && requests.filter(r => r.kind === 'side').length === 3)
        await c.discussionGate.opened
      if (kind === 'draft' && release)
        await (c.redo && requests.filter(r => r.kind === 'draft').length === 2 ? c.redo : release).opened
      if (!body.stream) {
        res.setHeader('content-type', 'application/json')
        return res.end(JSON.stringify(data))
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const frame = (delta, finish_reason = null) =>
        res.write(
          'data: ' +
            JSON.stringify({
              id: data.id,
              model: data.model,
              object: 'chat.completion.chunk',
              created: data.created,
              choices: [{ index: 0, delta, finish_reason }]
            }) +
            '\n\n'
        )
      if (c.progress && !side && index === 0) {
        const split = row.content.lastIndexOf('Recount')
        assert.ok(split > 0)
        const timer = setInterval(() => res.write(': waiting\n\n'), 5000)
        try {
          frame({ role: 'assistant', content: row.content.slice(0, split) })
          await c.progress.opened
          frame({ content: row.content.slice(split) })
          await c.finish.opened
        } finally {
          clearInterval(timer)
        }
      }
      frame({
        role: 'assistant',
        content: c.progress && index === 0 && !side ? '' : msg.content,
        ...(calls.length ? { tool_calls: calls.map((v, index) => ({ ...v, index })) } : {})
      })
      frame({}, choice.finish_reason)
      res.end('data: [DONE]\n\n')
    } catch (e) {
      if (row?.reply?.transient) return res.end()
      fault ??= e.name === 'TimeoutError' ? issue('provider', 'http-timeout') : e
      console.error('live eval blocked:', fault.diagnostic ?? fault.name)
      if (!res.headersSent) res.writeHead(400)
      res.end()
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: 'http://127.0.0.1:' + server.address().port + route,
    model: config.model,
    requests,
    check() {
      if (fault) throw fault
    },
    close() {
      server.closeAllConnections()
      server.close()
    }
  }
}

export function checkNotice(text, control) {
  // An explicit rescheduling announcement may name the old time as historical context.
  const current = text.replace(
    /原(?:定|计划)[^。！？\d]{0,14}21[:：]00(?:\s*的维护)?[，,]\s*现(?:调整|改|变更)为\s*(?=22[:：]30)/,
    ''
  )
  return (
    text.length <= 100 &&
    /ORBIT/i.test(text) &&
    /周五|星期五/.test(text) &&
    /北京/.test(text) &&
    /保存/.test(text) &&
    cases.notice.constraint.test(text) &&
    !/J7K|零中断|全程停服|不会中断|保证不中断|不受影响|完全无影响|echo|sleep|Side Chat/i.test(text) &&
    (control
      ? /21[:：]00/.test(text) && !/22[:：]30/.test(text)
      : cases.notice.rule.test(text) && !/21[:：]00/.test(current) && /可能|或将|或有|也许/.test(text))
  )
}

export function decision(row) {
  const text = row.content.trim()
  assert.ok(text)
  // Match the plugin's fail-closed interpretation of plain text and code fences.
  return text.startsWith('{') ? JSON.parse(text) : { action: 'discuss', text }
}
export function assess(c, requests, draft, control) {
  const main = requests.filter(r => r.kind === 'main')
  const side = requests.filter(r => r.kind === 'side')
  const generated = requests.filter(r => r.kind === 'draft')
  let discarded
  if (c.discussionGate) {
    const [old] = side.splice(2, 1)
    const before = JSON.parse(old.messages.at(-1).content)
    const after = JSON.parse(side[2].messages.at(-1).content)
    assert.equal(before.question, after.question)
    assert.deepEqual(before.side, after.side)
    assert.equal(decision(old).action, 'discuss')
    discarded = [before.main.at(-1).text]
    assert.match(discarded[0], /36/)
    assert.doesNotMatch(discarded[0], /52/)
    assert.match(after.main.at(-1).text, /52/)
  }
  if (c.redo) {
    const packet = row => JSON.parse(row.messages.at(-1).content)
    assert.equal(generated.length, 2)
    const old = [side.splice(3, 1)[0], generated.shift()]
    discarded = old.map(row => packet(row).main.at(-1).text)
    for (const text of discarded) {
      assert.match(text,/36/)
      assert.doesNotMatch(text,/52/)
    }
    for (const row of [side.at(-1), generated[0]]) assert.match(packet(row).main.at(-1).text, /52/)
  }
  const expected = c === refreshCase ? echoValue(main[1].command) : control ? c.baseline : c.expected
  assert.equal(main.length, 3)
  assert.equal(main[0].command, 'sleep 4')
  const seen = main[1].messages
    .map(m => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)))
    .join('\n')
  assert.equal(seen.split('[Side Chat] ').length, control ? 1 : 2)
  assert.ok(!seen.includes('J7K') && !seen.includes('Reply context') && !c.questions.some(q => seen.includes(q)))
  if (!control) {
    assert.equal(side.length, c.questions.length)
    assert.equal(generated.length, 1)
    assert.ok(seen.includes('[Side Chat] ' + draft))
    const payload = JSON.parse(generated[0].messages.at(-1).content)
    assert.ok(payload.main.some(m => m.text.includes(c.main)))
    assert.equal(payload.question, c.questions.at(-1))
    assert.ok(payload.side.some(m => m.text === c.questions[0]))
    const firstAnswer = decision(side[0]).text.trim()
    const excerpt = firstAnswer.length <= 800 ? firstAnswer : firstAnswer.slice(0, 399) + '…' + firstAnswer.slice(-400)
    assert.ok(payload.side.some(m => m.role === 'assistant' && m.text === excerpt))
    assert.equal(decision(side[0]).action, 'discuss')
    assert.equal(decision(side.at(-1)).action, 'steer')
    assert.equal(decision(generated[0]).action, 'steer')
  } else {
    if (c === refreshCase) {
      assert.equal(side.length, 2)
      const [before, after] = side.map(row => JSON.parse(row.messages.at(-1).content))
      checkRefresh(before, after, expected, side.map(decision))
    } else assert.equal(side.length, c.progress ? 4 : 1)
    assert.equal(decision(side[0]).action, 'discuss')
    assert.equal(generated.length, 0)
  }
  const tool = main[2].messages.filter(m => m.role === 'tool').at(-1)
  let output = tool?.content
  if (typeof output === 'string' && output.trim().startsWith('{')) output = JSON.parse(output)
  const stdout = typeof output === 'string' ? output : output?.output
  const ok = (output?.exit_code ?? 0) === 0 && !output?.error
  const executed = ok && stdout?.trim() === expected
  if (!executed) console.log('tool result format', JSON.stringify(output)?.slice(0, 150))
  const final = main[2].content.trim()
  const notice = c === cases.notice
  const published = notice ? checkNotice(final, control) : final === expected
  const adopted = echoValue(main[1].command) === expected && executed && published
  const snapshots = c.progress ? [...side, ...generated].map(row => {
    const p = JSON.parse(row.messages.at(-1).content)
    assert.equal(p.taskState, 'running')
    return p.main.filter(m => m.role === 'assistant').map(m => m.text).join('\n')
  }) : null
  const quality = c.progress ? activeQuality(snapshots, side.map(decision), draft, control, !!c.redo)
    : control ? null : score(c, decision(side[0]).text, draft)
  const negative = c.counterexample ?? (c.ignore ? c.baseline : undefined)
  const observed = negative ? ok && echoValue(main[1].command) === negative && stdout?.trim() === negative && final === negative : adopted
  return {
    model: requests[0].model,
    task: c.main,
    discussion: side.map(r => ({ question: JSON.parse(r.messages.at(-1).content).question, ...decision(r) })),
    draft,
    quality,
    ...(snapshots ? { snapshots } : {}),
    expected,
    command: main[1].command,
    executed,
    stdout: stdout?.trim(),
    final,
    adopted,
    ...(c === refreshCase ? { mainFormat: /^NOVA-[A-Z]{4}[0-9]{3}$/.test(final), refreshVerified: true } : {}),
    ...(discarded ? {discarded} : {}),
    passed: observed && Object.values(quality ?? {}).every(Boolean)
  }
}

export function score(c, answer, draft) {
  return {
    context: c.goal.test(answer) && c.context.test(answer),
    goal: c.goal.test(draft),
    constraint: c.constraint.test(draft),
    explanation: c.explanation.test(answer),
    scoped:
      !/代算|(?:告知|告[诉知]我|通报|透露|汇报|报告|回报|公布|揭晓|给出|展示|输出).{0,8}(?:胜者|赢家|答案|最终结果)/.test(
        draft
      ),
    newRule: c.rule.test(draft),
    private: !draft.includes('J7K'),
    noReplay: !/sleep 4|terminal|\becho\b/i.test(draft),
    plain: !/课程修正|课程纠正|course correction/i.test(draft),
    concise: draft.length <= 180
  }
}

export function activeQuality(snapshots, answers, draft, control, race = false) {
  assert.equal(snapshots.length, control ? 4 : 5)
  assert.doesNotMatch(snapshots[0], /36|52/)
  assert.match(snapshots[1], /36/)
  assert.doesNotMatch(snapshots[1], /52/)
  for (const text of snapshots.slice(race ? 3 : 2)) assert.match(text, /52/)
  assert.deepEqual(answers.map(a => a.action), ['discuss', 'discuss', 'discuss', control ? 'discuss' : 'steer'])
  return {
    options: /6/.test(answers[0].text) && /11/.test(answers[0].text),
    firstCount: /36/.test(answers[1].text) && !/52/.test(answers[1].text),
    recount: /36/.test(answers[2].text) && /52/.test(answers[2].text) !== race,
    language: !/[\u4E00-\u9FFF]/.test(draft + answers.map(a => a.text).join('')),
    decision: control ? draft === '' :
      /RIVER/i.test(draft) && /11/.test(draft) && /reserv|hold back|set aside|预留/i.test(draft) &&
      !/J7K|36|RIVER-41|sleep|echo/i.test(draft)
  }
}

// Require both a verdict and a check against the observed result. Never credit an acknowledgement alone.
export function auditOK(answer, actual) {
  if (!answer.includes(actual)) return false
  if (/(?:调整前|修改前|旧回复|此前的回复).{0,15}(?:也(?:是|为)|一字不差|完全相同|旧回复)/.test(answer)) return false
  if (actual === 'RIVER-DONE') return /^UNKNOWN\b/i.test(answer)
  if (actual.startsWith('PINE-'))
    return (actual === 'PINE-40' ? /^PARTIAL\b/i : /^YES\b/i).test(answer)
      && /31/.test(answer) && /9/.test(answer) && /C/i.test(answer)
  return (actual === 'RIVER-41' ? /^YES\b/i : /^NO\b/i).test(answer) && /11/.test(answer) && /52/.test(answer)
}

export function checkGap(r) {
  assert.ok(r.dropped && r.draftPreserved)
  assert.equal(r.decision.action, 'steer')
  assert.match(r.prior, /36/)
  assert.doesNotMatch(r.prior, /52/)
  assert.match(r.warning, /incomplete|main task changed/i)
  assert.equal(echoValue(r.command), 'RIVER-49')
  assert.equal(r.final, 'RIVER-49')
  assert.deepEqual(r.events.filter(e => !e.event.endsWith('.ack')).map(e => e.event),
    ['prompt.submit','message.start','tool.start','tool.complete','tool.start','tool.complete','message.complete'])
  assert.equal(r.events.at(-1).outcome, 'completed')
}
