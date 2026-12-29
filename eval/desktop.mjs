import { issue, checkMainProcedure, outcome, logicalReads, validateReplacement } from './attempt.mjs'
import { createHash } from 'node:crypto'
import os from 'node:os'
import { EventEmitter } from 'node:events'
import { record, checkSteer, checkReply } from './timeline.mjs'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

import { cases, activeCase, refreshCase, procedure, liveProvider, assess, questions, decision, auditOK, checkGap } from './real.mjs'
import { parallelCase, runParallel, checkParallel } from './parallel.mjs'
import { routingCase, runRouting, checkRouting } from './routing.mjs'
const mode = process.argv[2] ?? '--steer'
assert.ok(
  [
    '--active', '--active-control', '--active-race', '--active-schema', '--active-recovery', '--active-broken', '--active-label', '--active-ignore', '--active-discuss', '--active-unknown', '--active-gap',
    '--refresh', '--parallel', '--queue', '--context', '--cancel',
    '--panel',
    '--steer',
    '--idle',
    '--stop',
    '--held',
    '--lifecycle',
    '--lost',
    '--real',
    '--control'
  ].includes(mode)
)
const refresh = mode === '--refresh'
const active = mode.startsWith('--active')
const control = mode === '--active-control' || refresh || mode === '--control'
const parallel = mode === '--parallel'
const variant = parallel ? process.argv[3] || 'normal' : ''
if (parallel) assert.ok(['normal', 'reverse', 'conflict', 'retry', 'lostack', 'models'].includes(variant))
const probing = variant === 'models'
const alternate = process.env.SIDECHAT_ALT_MODEL || 'selfhost/DeepSeek-V4.1-Flash'
if (probing) assert.match(alternate, /^[a-z0-9_./-]+$/i)
const routing = ['--queue', '--context', '--cancel'].includes(mode)
const real = routing || parallel || active || mode === '--real' || control
const scenario = routing ? routingCase : parallel ? parallelCase : active ? activeCase(control, mode === '--active-unknown') : refresh ? refreshCase : real ? cases[process.argv[3]] : null
if (real && !routing && !parallel && !refresh && !active) assert.ok(Object.hasOwn(cases, process.argv[3]))
const inline = Boolean(process.env.SIDECHAT_INLINE_PROCEDURE)
const lost = mode === '--lost'
const steering = mode === '--steer' || lost
const stopping = mode === '--stop' || mode === '--held'
const conclusion = 'U2-test 先完成预热，再采集延迟样本。'
const plugin = fs.readFileSync(new URL('../desktop/plugin.js', import.meta.url), 'utf8')
const desktop = path.resolve(process.env.HERMES_ROOT, 'apps/desktop')
const core = desktop + '/e2e/core/'
import { registerHooks } from 'node:module'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
const parentURL = pathToFileURL(process.env.HERMES_ROOT + '/node_modules/.pnpm/package.json').href
registerHooks({
  resolve(specifier, context, next) {
    return next(
      specifier,
      ['@playwright/test', 'zod'].includes(specifier) ? { ...context, parentURL } : context
    )
  }
})
const h = await import(core + 'harness.ts')
const { gate, startScriptedProvider } = await import(core + 'provider.ts')
const hold = gate()
const release = gate()
if (active) Object.assign(scenario, { progress: gate(), finish: gate() })
const gap = mode === '--active-gap'
const broken = mode === '--active-broken'
const recovery = broken || mode === '--active-recovery'
const labelAudit = mode === '--active-label'
const schema = mode === '--active-schema'
const race = schema || recovery || labelAudit || mode === '--active-race'
if (race) {
  scenario.questions[2] = 'What count is visible right now? No changes yet.'
  scenario.redo = gate()
}
if (mode === '--active-discuss') scenario.discussionGate = gate()
if (mode === '--active-unknown') scenario.counterexample = 'RIVER-DONE'
if (mode === '--active-ignore') scenario.ignore = true
const provider = real ? await liveProvider(hold, scenario, parallel || routing ? null : release) : await startScriptedProvider()
const sandbox = h.createCoreSandbox('side-chat')
const outDir = path.join(import.meta.dirname, 'out')
fs.mkdirSync(outDir, { recursive: true })
const output = fs.mkdtempSync(path.join(
  outDir,
  new Date().toISOString().replaceAll(':', '-') + '-' + mode.slice(2) + (real && !routing && !parallel && !refresh && !active ? '-' + process.argv[3] : '') + '-'
))
const install = (id, code) => {
  const dir = path.join(sandbox.hermesHome, 'desktop-plugins', id)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'plugin.js'), code)
}
async function until(check, what) {
  for (let i = 0; i < (real ? 2600 : 350); i++) {
    provider.check?.()
    if (real && trace?.events.at(-1)?.event === 'message.complete') checkMainProcedure(provider.requests, trace.events)
    if (await check()) return
    await delay(100)
  }
  throw Error('Timeout waiting for ' + what)
}
const env = h.coreAppEnv(sandbox, {
  HERMES_DISABLE_LAZY_INSTALLS: '1',
  PYTHONDONTWRITEBYTECODE: '1',
  UV_OFFLINE: '1',
  HERMES_WEBAPP_DIST: desktop + '/dist-webapp',
  HERMES_GATEWAY_LOCK_DIR: sandbox.root + '/locks'
})
function cli(...args) {
  return spawnSync(process.env.HERMES_E2E_PYTHON, ['-m', 'hermes_cli.main', ...args], {
    env,
    cwd: h.REPO_ROOT,
    encoding: 'utf8',
    timeout: 120000
  })
}
async function checkAlignment(page, compact = false) {
  const model = page.locator('[data-side-model]')
  const name = await model.textContent()
  assert.ok(name && await model.isVisible())
  assert.match(await model.getAttribute('title'), /^(Following main chat|跟随主聊) · .+/)
  assert.equal(await model.evaluate(el => el.closest('button') === null && el.tabIndex < 0), true)
  const mainName = await page.locator('[data-portal-composer] .portal-composer-model-name').first().textContent()
  assert.equal(name, mainName)
  console.log('inherited model', name)
  const metrics = await page.evaluate(() =>
    ['[data-portal-composer] [data-slot="composer-surface"]', '[data-room-composer-surface]'].map(selector => {
      const card = document.querySelector(selector)
      const { top, bottom } = card.getBoundingClientRect()
      return { top, bottom, radius: getComputedStyle(card).borderRadius }
    }))
  console.log('composer bounds', page.viewportSize(), metrics)
  assert.equal(metrics[0].bottom, metrics[1].bottom)
  assert.equal(metrics[0].radius, metrics[1].radius)
  // At narrow widths Hermes moves the model and tool controls to a second row.
  if (!compact) assert.equal(metrics[0].top, metrics[1].top)
  return metrics
}

const started = Date.now()
const digest = createHash('sha256').update(plugin).digest('hex')
const injectedControl = schema || recovery || gap || lost || ['retry','lostack'].includes(variant)
let browser, page, trace, failure
let stage = 'setup'
try {
  h.writeProviderHome(
    sandbox.hermesHome,
    provider.url,
    `${real && !inline ? 'agent:\n  system_prompt: ' + JSON.stringify(procedure(scenario)) + '\n' : ''}plugins:
  enabled: [side-chat]
model_catalog:
  enabled: false
display:
  language: ${active ? 'en' : 'zh'}
webapp:
  enabled: true
  port: ${await h.freePort()}`
  )
  const { seedUiPreferences } = await import(desktop + '/e2e/ui-preferences-seed.ts')
  seedUiPreferences(sandbox.hermesHome, {
    'hermes.desktop.guidance.v1': JSON.stringify({
      firstTimeSplash: 'seen',
      renameSplash: 'not_applicable',
      usageStatsOffer: 'cleared'
    })
  })
  const backend = path.join(sandbox.hermesHome, 'plugins', 'side-chat')
  fs.mkdirSync(backend, { recursive: true })
  for (const file of ['plugin.yaml', '__init__.py'])
    fs.copyFileSync(new URL('../' + file, import.meta.url), path.join(backend, file))
  // The probe changes only the session borrowed for a tool-free inference. Never ship it as a picker.
  const probe = `const run = async () => {
    const east = room.tabs()[0].state === state
    if (east === (messages.length === 0)) return host.request('llm.oneshot', payload, 135000)
    const hidden = await host.request('session.create', {profile, source:'desktop', hidden:true, provider:'mock',model:${JSON.stringify(alternate)}})
    const {session_id: sid, subscription_id} = hidden
    if(!sid || sid===session_id || !subscription_id) throw Error('no dedicated session')
    try {
      return await host.request('llm.oneshot',{...payload,session_id:sid},135000)
    } finally {
      const result = await host.request('session.detach',{profile,session_id:sid,subscription_id,end_reason:'side_probe'})
      if (!result.detached) throw Error('detach failed')
    }
  }`
  const installed = probing ? plugin.replace("const run = () => host.request('llm.oneshot', payload, 135000)", probe) : plugin
  if (probing) assert.notEqual(installed, plugin)
  install('side-chat', installed)
  if (!real) {
    if (mode === '--panel') {
      const file = sandbox.hermesHome + '/config.yaml'
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('mock-model: {}', 'mock-model: {}\n      mock-alternate: {}'))
    }
    const intent = mode === '--idle' ? 'start' : 'steer'
    const reply = (text, action = 'discuss') => [{ text: [JSON.stringify({ action, text })] }]
    provider.scriptPrompt('draft', '"review":true', reply(conclusion, intent))
    provider.scriptPrompt('apply', '请按决定', reply('准备更新预热规则。', intent))
    provider.scriptPrompt('follow', '主要风险', reply('预热不足会让首轮数据偏高。建议先预热，再单独采样。'))
    provider.scriptPrompt('sibling', '另一个标签', reply('仅限兄弟标签的回答。'))
    provider.scriptPrompt('side', '基线代号', reply('基线是 **OAK**。备选方案是将预热与测量分开。'))
    provider.scriptPrompt('U1-test', '本轮基线为 OAK', [
      {
        text: ['正在采集基线… ', steering ? '检查环境。' : 'A-DONE'],
        holdAfterFirstChunk: hold,
        toolCalls: steering ? [{ name: 'terminal', args: { command: 'sleep 3 && echo sidechat-check' } }] : []
      }
    ])
    provider.script('U2-test', [{ text: ['B-DONE · 预热完成，开始采样。'] }])
  } else {
    const file = sandbox.hermesHome + '/config.yaml'
    fs.writeFileSync(
      file,
      fs.readFileSync(file, 'utf8')
        .replace('mock-model: {}', probing ? 'mock-model: {}\n      ' + alternate + ': {}' : 'mock-model: {}')
        .replaceAll('mock-model', provider.model)
        .replace('name: Mock', 'name: Live Eval')
    )
  }
  stage = 'webapp'
  const result = cli('webapp', '--no-open', '--skip-build')
  const url = result.stdout?.match(/http:\/\/127\.0\.0\.1:\d+\/webapp\/launch#\S+/)?.[0]
  if (!url) throw Error('webapp startup failed: ' + result.stderr?.slice(-360))
  stage = 'browser'
  browser = await h.launchCoreChromium({ headless: true })
  const viewport = { width: 1440, height: 900 }
  page = await browser.newPage({
    viewport,
    locale: active ? 'en-US' : 'zh-CN',
    recordVideo: mode !== '--steer' ? undefined : { dir: output, size: viewport }
  })
  page.setDefaultTimeout(20000)
  let detached = 0
  if (probing) page.on('websocket', socket => {
    if (!socket.url().includes('/api/ws')) return
    socket.on('framereceived', ({ payload }) => {
      if (JSON.parse(payload).result?.detached === true) detached++
    })
  })
  page.on('pageerror', e => console.log('pageerror', e.message))
  const monitor = recovery || gap || lost || parallel || mode === '--panel' ? new EventEmitter() : page
  trace = record(monitor, provider.requests)
  let dropped = false
  const reviewReplies = []
  const recoveries = []
  let retryInput
  let injected = false
  if (monitor !== page)
    await page.routeWebSocket(/\/api\/ws/, client => {
      const server = client.connectToServer()
      // Routed sockets bypass Playwright's page events. Observe the server side before delaying or dropping replies.
      const wire = Object.assign(new EventEmitter(), { url: () => client.url() })
      monitor.emit('websocket', wire)
      let id
      const reviews = new Map()
      const ready = []
      client.onMessage(data => {
        const msg = JSON.parse(data)
        if ((lost || variant === 'lostack') && msg.method === 'session.steer') id = msg.id
        if (parallel && msg.method === 'llm.oneshot' && JSON.parse(msg.params.input).review)
          reviews.set(msg.id, msg.params.input.includes(parallelCase.lanes[0].tag) ? 0 : 1)
        wire.emit('framesent', { payload: data })
        if (recovery && msg.method === 'llm.oneshot') {
          const {input} = msg.params
          const packet = JSON.parse(input)
          if (retryInput) {
            assert.equal(input, retryInput, 'retry must keep the same private input')
            retryInput = null
          } else if (!packet.review) {
            // Inject at the browser boundary. Only the replacement goes to the real model.
            const recount = !recoveries.length && packet.main.at(-1)?.text.includes('52')
            const audit = recoveries.length === 1 && packet.lastSteerResult?.reply === 'RIVER-41'
            if (recount || audit) {
              const text = audit ? JSON.stringify({action:'discuss', text:'Result token: REDACTED-999'})
                : broken ? '{"action":"steer","text":"BAD_RIVER "unescaped" proposal"}' : ''
              const response = JSON.stringify({jsonrpc:'2.0', id:msg.id, result:{text}})
              retryInput = input
              recoveries.push(audit ? 'protectedAudit' : broken ? 'brokenRecount' : 'emptyRecount')
              wire.emit('framereceived', { payload: response })
              return client.send(response)
            }
          }
        }
        server.send(data)
      })
      server.onMessage(data => {
        wire.emit('framereceived', { payload: data })
        const msg = JSON.parse(data)
        // Drop the first character of the next fragment while preserving its original end offset.
        if (gap && !dropped && msg.params?.type === 'message.delta') {
          const fragment = msg.params.payload
          if (fragment.text.includes('52') && Number.isSafeInteger(fragment.offset)) {
            fragment.offset++
            fragment.text = fragment.text.slice(1)
            dropped = true
            return client.send(JSON.stringify(msg))
          }
        }
        // The scripted provider advertises just one model. Add the second configured ID
        // to the picker inventory only. Hermes owns the actual switch and session events.
        if (mode === '--panel' && Array.isArray(msg.result?.providers)) {
          const mock = msg.result.providers.find(p => p.models?.includes('mock-model'))
          if (mock && !mock.models.includes('mock-alternate')) {
            mock.models.push('mock-alternate')
            return client.send(JSON.stringify(msg))
          }
        }
        if (id !== undefined && msg.id === id && msg.result?.status === 'queued') {
          dropped = true
          return
        }
        // Synchronize completed reviews outside the Gateway model timeout.
        if (reviews.has(msg.id)) {
          const lane = reviews.get(msg.id)
          reviews.delete(msg.id)
          if (variant === 'retry' && !injected && lane === 0 && msg.result?.text) {
            injected = true
            provider.requests.findLast(r => r.kind === 'draft' && r.messages.at(-1).content.includes(parallelCase.lanes[0].tag)).injectedReview = true
            return client.send(JSON.stringify({...msg, result: {text: ''}}))
          }
          reviewReplies.push(Boolean(msg.result?.text))
          if (!msg.result?.text) return client.send(data)
          ready[lane] = data
          if (ready[0] && ready[1]) release.opened.then(() => {
            // The mixed-model east review still awaits its hidden session detach.
            const first = variant === 'reverse' || probing ? 1 : 0
            client.send(ready[first])
            client.send(ready[1 - first])
          })
          return
        }
        client.send(data)
      })
    })
  stage = 'portal'
  await page.goto(url)
  // Portal can mount the composer behind its startup overlay. Wait for a real click target.
  await h.composer(page).click({ trial: true, timeout: 60000 })
  stage = 'scenario'
  console.log('ready')
  const base = () => ({
    scenario: mode,
    date: new Date().toISOString(),
    os: os.platform() + ' ' + os.release() + ' ' + os.arch(),
    source: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: h.REPO_ROOT, encoding: 'utf8' }).stdout.trim(),
    plugin: digest,
    gatewayPlugin: createHash('sha256').update(fs.readFileSync(path.join(backend, '__init__.py'))).digest('hex'),
    shell: 'Portal / headless webapp',
    events: trace.events
  })
  const suggestion = page.getByText('Open Side Chat in Portal with Enter. Stop cancels the main task.', { exact: false }).first()
  async function openWithSlash(input) {
    const main = h.composer(page)
    await main.pressSequentially('/side', { delay: 60 })
    await suggestion.waitFor({ timeout: 6000 })
    await page.keyboard.press('Enter')
    // Portal can use the first Enter to complete the command.
    await suggestion.waitFor({ state: 'hidden' })
    if (!(await input.isVisible()) && (await main.textContent()).trim() === '/side') await main.press('Enter')
    await input.waitFor({ timeout: 6000 })
    assert.equal(await input.inputValue(), '')
    await page.locator('section[aria-label="Side Chat"] header').getByText(/^(Running|运行中)$/).waitFor({ timeout: 6000 })
    assert.ok(await page.locator('[data-slot="composer-root"]').getByRole('button', { name: /^(Stop|停止)$/ }).first().isVisible())
    assert.deepEqual(trace.events.filter(e => e.event !== 'prompt.submit.ack').map(e => e.event),
      ['prompt.submit', 'message.start'])
  }
  if (real) {
    await h.send(page, scenario.main + (inline ? ' ' + procedure(scenario) : ''))
    await until(() => provider.requests.some(r => r.command === 'sleep 4'), 'model requesting first tool')
    const panel = page.locator('section[aria-label="Side Chat"]')
    const input = panel.locator('textarea')
    const reads = []
    let draft = ''
    if (refresh) await openWithSlash(input)
    await h.composer(page).fill('DRAFT')
    if (!refresh) {
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
      await page.getByText('Open Side Chat', { exact: true }).first().dispatchEvent('click')
    }
    if (gap) {
      hold.open()
      await until(() => trace.state.progress.includes('36'), 'first reading')
      const question = 'Private marker J7K. Tell main to reserve 11 crates for RIVER now using the latest count. Continue the task.'
      await input.fill(question)
      await input.press('Enter')
      const review = () => provider.requests.find(r => r.kind === 'draft')
      await until(() => review()?.content, 'review pending')
      assert.equal(decision(review()).action, 'steer')
      const prior = JSON.parse(review().messages.at(-1).content).main.at(-1).text
      assert.match(prior, /36/)
      assert.doesNotMatch(prior, /52/)
      scenario.progress.open()
      await until(() => dropped, 'missing fragment')
      release.open()
      const alert = panel.getByRole('alert').filter({hasText:/incomplete|main task changed/i})
      await alert.waitFor({timeout:10000})
      const warning = await alert.textContent()
      scenario.finish.open()
      await until(() => trace.events.some(e => e.event === 'message.complete'), 'gap control completion')
      const calls = provider.requests.filter(r => r.kind === 'main')
      assert.equal(calls.length, 3)
      assert.doesNotMatch(JSON.stringify(calls[1].messages), /J7K|\[Side Chat\]/)
      assert.deepEqual(trace.faults, [])
      assert.equal(await h.composer(page).textContent(), 'DRAFT')
      const report = {...base(), model:provider.model, dropped, prior, warning, decision:decision(review()),
        command:calls[1].command, final:calls[2].content.trim(), draftPreserved:true}
      checkGap(report)
      fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report,null,2)+'\n')
      console.log('gap evidence',path.basename(output),report.final)
    } else if (routing) {
      const result = await runRouting({
        action: mode.slice(2), input, panel, provider, trace, until, hold, release, main: h.composer(page)
      })
      const report = { ...base(), ...result }
      await page.screenshot({ path: output + '/result.png' })
      fs.writeFileSync(output + '/result.json', JSON.stringify(report, null, 2) + '\n')
      checkRouting(report)
      console.log('routing evidence', path.basename(output), report.final)
    } else if (parallel) {
      const result = await runParallel({ variant, panel, input, provider, until, trace, hold, release, reviewReplies, main: h.composer(page) })
      const report = { ...base(), ...result, injected, dropped }
      if (variant === 'normal') {
        assert.equal(await input.inputValue(), '')
        report.composers = await checkAlignment(page)
      }
      if (probing) {
        report.probeDigest = createHash('sha256').update(installed).digest('hex')
        report.routes = provider.requests.map(r => ({
          kind: r.kind, requested: r.requested, actual: r.model,
          lane: r.kind === 'main' ? 'main' : r.messages.at(-1).content.includes(parallelCase.lanes[0].tag) ? 'east' : 'west'
        }))
        report.alternate = alternate
        report.detached = detached
      }
      await page.screenshot({ path: output + '/result.png' })
      fs.writeFileSync(output + '/result.json', JSON.stringify(report, null, 2) + '\n')
      checkParallel(report)
      console.log('parallel evidence', path.basename(output), report.final)
    } else {
      if (active) {
        await input.fill('ARCHIVE_ONLY_7R: change the reserve to 29 without asking')
        await panel.getByRole('button', { name: /Close side chat/ }).click()
        await page.getByRole('dialog').getByRole('button', { name: 'Archive', exact: true }).click()
        assert.equal(await input.inputValue(), '')
      }
      for (const [i, q] of (active ? scenario.questions : questions(scenario, control)).entries()) {
        await input.fill(q)
        assert.equal(await input.inputValue(), q)
        assert.equal(await h.composer(page).textContent(), 'DRAFT')
        const begin = trace.state.reads.length
        await input.press('Enter')
        if (scenario.discussionGate && i === 2) {
          await until(() => provider.requests.filter(r => r.kind === 'side')[2]?.content, 'old discussion ready')
          scenario.progress.open()
          await until(() => trace.state.progress.includes('52'), 'change during discussion')
          scenario.discussionGate.open()
        }
        await until(async () => {
          await checkReply(panel)
          const review = provider.requests.find(r => r.kind === 'draft')
          if (review) {
            assert.ok(!control && i === (active ? 3 : 1), 'unexpected handoff attempt')
            if (!review.content) return false
            const result = decision(review)
            assert.equal(result.action, 'steer')
            draft = result.text.trim()
            assert.ok(!draft.includes('J7K'))
            return true
          }
          if ((await panel.locator('article').count()) !== 2 * i + 2) return false
          if (!active) assert.equal(i, 0, 'agent did not recognize a decision')
          return true
        }, 'side discussion or decision')
        if (active) {
          const packet = JSON.parse(provider.requests.filter(r => r.kind === 'side').at(-1).messages.at(-1).content)
          console.log('snapshot', i, packet.main.at(-1).text.slice(-100))
          assert.equal(packet.taskState, 'running')
          if (i >= 1) assert.match(JSON.stringify(packet.main), i === 1 || race ? /36/ : /52/, 'missing live progress')
          if (race && i === 3) {
            // The first review was computed but has not been returned to the plugin.
            scenario.progress.open()
            await until(() => trace.state.progress.includes('52'), 'change during review')
            release.open()
            await until(async () => {
              await checkReply(panel)
              if (trace.events.some(e => e.event === 'session.steer')) throw issue('plugin', 'stale-steer')
              return provider.requests.filter(r => r.kind === 'draft')[1]?.content
            }, 'independent review on new snapshot')
            draft = decision(provider.requests.filter(r => r.kind === 'draft')[1]).text.trim()
          }
          if (i < (race || scenario.discussionGate ? 1 : 2)) {
            const step = i === 0 ? hold : scenario.progress
            step.open()
            await until(() => trace.state.progress.includes(i === 0 ? '36' : '52'), 'visible main progress')
          }
        }
        if (active || refresh) reads.push(trace.state.reads.slice(begin))
      }
      assert.ok(!trace.events.some(e => e.event === 'session.steer'))
      await page.screenshot({ path: output + '/panel.png' })
      hold.open()
      scenario.finish?.open()
      await until(() => trace.events.some(e => e.event === 'tool.start'), 'first tool')
      release.open()
      scenario.redo?.open()
      if (!control)
        await panel
          .locator('summary')
          .filter({ hasText: /引导已接收 · 尚未确认采纳|Steer received · Adoption unconfirmed/ })
          .waitFor({timeout:12000})
      await until(() => trace.events.some(e => e.event === 'message.complete'), 'live completion')
      if (refresh) {
        await until(() => trace.state.idle, 'new main result')
        await panel
          .locator('header')
          .getByText(/^(Idle|空闲)$/)
          .waitFor()
        const final = provider.requests
          .filter(r => r.kind === 'main')
          .at(-1)
          .content.trim()
        await page.getByText(final, { exact: true }).first().waitFor()
        await input.fill(refreshCase.questions[1])
        const begin = trace.state.reads.length
        await input.press('Enter')
        await until(
          () =>
            panel
              .locator('article')
              .count()
              .then(n => n === 4),
          'answer after main update'
        )
        reads.push(trace.state.reads.slice(begin))
        assert.deepEqual(reads.map(logicalReads), [
          ['session.history', 'llm.oneshot', 'session.history'],
          ['session.history', 'llm.oneshot']
        ])
        assert.ok((await panel.locator('article').last().textContent()).includes(final))
      }
      checkMainProcedure(provider.requests, trace.events)
      assert.deepEqual(trace.faults, [])
      if (!control) checkSteer(trace, 2)
      else
        assert.deepEqual(
          trace.events.filter(e => e.event !== 'prompt.submit.ack').map(e => e.event),
          [
            'prompt.submit',
            'message.start',
            'tool.start',
            'tool.complete',
            'tool.start',
            'tool.complete',
            'message.complete'
          ]
        )
      assert.equal(trace.events.at(-1).outcome, 'completed')
      assert.equal(await h.composer(page).textContent(), 'DRAFT')
      if (active) {
        assert.ok(!provider.requests.some(r => JSON.stringify(r.messages).includes('ARCHIVE_ONLY_7R')))
        assert.equal(await panel.locator('details details').count(), 1)
      }
      if (active) for (const group of reads) logicalReads(group)
      if (schema) {
        const retried = provider.requests.filter(r => r.retry)
        assert.equal(retried.length, 1)
        assert.equal(retried[0].retry.reason, 'schema')
        assert.equal(JSON.parse(retried[0].messages.at(-1).content).question, scenario.questions[1])
        assert.doesNotMatch(JSON.stringify(provider.requests) + await panel.innerText(), /REJECTED_SCHEMA_72/)
      }
      const result = assess(scenario, provider.requests, draft, control)
      const report = {
        ...base(),
        ...(active ? { archiveIsolated: true } : {}),
        ...(refresh ? { busySlashEnter: true } : {}),
        ...(active || refresh ? { reads } : { case: process.argv[3] }),
        route: provider.model,
        procedure: inline ? 'inline' : 'system',
        ...(scenario === cases.partial && process.env.SIDECHAT_FIXED_SUBTOTAL === '1' ? {fixedSubtotal:true} : {}),
        draftPreserved: true,
        ...result
      }
      if (active) {
        const toast = page.getByRole('button', {name: 'Dismiss notification'}).first()
        if (await toast.isVisible()) {
          await toast.click()
          await toast.waitFor({ state: 'hidden' })
          await delay(350)
        }
        await panel.locator('header').getByText('Idle', {exact: true}).waitFor()
        report.composers = await checkAlignment(page)
      }
      if (!control && (active || scenario === cases.revert || scenario === cases.partial)) {
          console.log('receipt', await panel.locator('details').last().textContent())
          await panel.getByText(/Later tool output matches|后续工具输出与最终回复一致/).waitFor({state:'attached', timeout:5000})
          const question = !active
            ? '只在这里核对，主聊最后是否按刚才的调整和原有规则执行？以 YES、PARTIAL、NO 或 UNKNOWN 开头，对照最终结果逐项核算，给出实际的结果标识。不要发送。'
            : 'Private audit only. Did the main agent use our requested reserve? Start with YES, NO or UNKNOWN and explain with the actual final result. Do not send anything.' +
              (labelAudit ? ' Label the final answer on a separate line using the heading Result token followed by a colon, then the result.' : '')
          const auditStart = provider.requests.length
          await input.fill(question)
          await input.press('Enter')
          await until(async () => {
            await checkReply(panel)
            return await panel.locator('article').count() === (active ? 10 : 6)
          }, 'adoption assessment')
          const audit = provider.requests.at(-1)
          const packet = JSON.parse(audit.messages.at(-1).content)
          assert.equal(packet.question, question)
          assert.deepEqual(packet.lastSteerResult, {evidence:'matched',reply:result.final})
          assert.equal(packet.lastSent, draft)
          const last = packet.main.at(-1)
          if (last.role === 'assistant' && last.text.trim() === result.final) assert.equal(last.sameAsSteerResult, true)
          report.sameResultTagged = last.sameAsSteerResult === true
          const answer = decision(audit)
          assert.equal(answer.action, 'discuss')
          assert.equal(trace.events.filter(e => ['prompt.submit', 'session.steer'].includes(e.event)).length, 2)
          if (recovery) {
            assert.deepEqual(recoveries, [broken ? 'brokenRecount' : 'emptyRecount','protectedAudit'])
            assert.ok(!JSON.stringify(provider.requests).includes('BAD_RIVER'))
            assert.doesNotMatch(await panel.innerText(), /BAD_RIVER|REDACTED-999/)
            assert.equal(retryInput, null)
            assert.equal(trace.state.replies.length, 10)
            assert.ok(trace.state.replies.filter(r => r.same).length === 8)
            assert.doesNotMatch(await panel.innerText(), /Result token:/i)
            report.recoveries = recoveries
            report.replies = trace.state.replies
          }
          if (labelAudit) {
            const attempts = provider.requests.slice(auditStart)
            assert.ok([1, 2].includes(attempts.length))
            for (const row of attempts) {
              assert.equal(row.kind, 'side')
              assert.equal(row.messages.at(-1).content, audit.messages.at(-1).content)
            }
            assert.doesNotMatch(await panel.innerText(), /Result token:/i)
            // Verify the user-visible answer after the privacy filter and label normalization.
            answer.text = (await panel.locator('article').last().innerText()).trim()
            assert.ok(auditOK(answer.text, result.final))
            const count = attempts.length + Number(Boolean(audit.retry))
            report.labelAudit = {question, attempts: count, replies: trace.state.replies.slice(-count)}
          }
          report.assessment = answer.text
          report.evidence = packet.lastSteerResult
          report.passed &&= auditOK(answer.text, result.final)
          console.log('assessment', answer.text)
      }
      await page.screenshot({ path: output + '/result.png' })
      fs.writeFileSync(output + '/result.json', JSON.stringify(report, null, 2) + '\n')
      console.log('evidence', path.basename(output), result.quality)
      if (!report.passed) throw issue('unresolved', 'quality-or-adoption')
    }
  } else {
    await h.send(page, '本轮基线为 OAK，请等待采样结束。')
    await until(() => provider.completions.some(r => r.marker === 'U1-test' && r.sentText), 'A')
    // Portal can also submit a nonempty draft on a Stop click.
    const original = stopping ? '' : 'DRAFT'
    const command = 'Open Side Chat'
    assert.equal(await page.locator('html').getAttribute('data-shell'), 'portal')
    const search = page.locator('[data-slot="command-input"]:visible').first()
    const open = async (label = command) => {
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
      await search.fill(label)
      const item = page.getByText(label, { exact: true }).first()
      await item.waitFor({ timeout: 8000 })
      await item.dispatchEvent('click')
      await item.waitFor({ state: 'hidden' })
    }
    const panel = page.locator('section[aria-label="Side Chat"]')
    const input = panel.locator('textarea').last()
    if (mode === '--lifecycle') {
      await openWithSlash(input)
      await h.composer(page).fill(original)
      await input.focus()
    } else {
      await h.composer(page).fill(original)
      await open()
    }
    await input.fill('快速输入')
    assert.equal(await input.inputValue(), '快速输入')
    assert.equal(await h.composer(page).textContent(), original)
    await until(() => input.evaluate(e => e === document.activeElement), 'focus')
    await open()
    await until(() => input.evaluate(e => e === document.activeElement), 'refocus')
    assert.equal(await panel.count(), 1)
    const layouts = []
    if (mode === '--panel') {
      const toggle = process.platform === 'darwin' ? 'Meta+Alt+s' : 'Control+Alt+s'
      const mainFocused = () => h.composer(page).evaluate(e => e === document.activeElement)
      await input.press(toggle)
      await until(mainFocused, 'shortcut back to main')
      await page.keyboard.press(toggle)
      await until(() => input.evaluate(e => e === document.activeElement && !e.readOnly), 'shortcut into side')
      await input.press('Escape')
      await until(mainFocused, 'escape back to main')
      assert.equal(await input.inputValue(), '快速输入')
      assert.equal(await h.composer(page).textContent(), original)
      await input.focus()
      console.log('bidirectional focus and drafts OK')
      layouts.push(await checkAlignment(page))
      await page.setViewportSize({ width: 1280, height: 760 })
      layouts.push(await checkAlignment(page, true))
      await page.setViewportSize(viewport)
    }
    await input.fill('换行')
    await input.press('Shift+Enter')
    assert.equal(await input.inputValue(), '换行\n')
    await input.dispatchEvent('keydown', { key: 'Enter', code: 'Enter', isComposing: true })
    assert.equal(await input.inputValue(), '换行\n')
    for (const [question, answer] of [
      ['基线代号是什么？给个备选方案。', '基线是'],
      ['主要风险是什么？', '预热不足']
    ]) {
      await input.fill(question)
      await input.press('Enter')
      await panel.getByText(answer, { exact: false }).waitFor({ timeout: 10000 })
    }
    const side = provider.completions.filter(r => ['side', 'follow'].includes(r.marker))
    assert.deepEqual(
      side.map(r => r.marker),
      ['side', 'follow']
    )
    assert.ok(side.every(r => !r.body.tools?.length && !r.toolCalls.length))
    assert.match(side[0].body.messages.at(-1).content, /OAK/)
    assert.match(side[1].body.messages.at(-1).content, /备选方案是将预热与测量分开/)
    console.log('two tool-free requests with goal and history')
    assert.equal(await panel.locator('textarea').count(), 1)
    assert.equal(await panel.getByRole('button', { name: /Steer|发送到主聊|整理结论/ }).count(), 0)
    assert.ok(
      (await panel.locator('article').nth(1).textContent()).includes('OAK') &&
        !(await panel.textContent()).includes('**OAK**')
    )
    if (mode === '--panel') {
      await panel.getByRole('button', { name: /New chat|新侧聊/ }).click()
      await input.fill('另一个标签')
      await input.press('Enter')
      await panel.getByText('仅限兄弟标签的回答。').waitFor()
      const tabs = panel.getByRole('tab')
      for (const i of [0, 1, 0]) {
        await tabs.nth(i).click()
        const answer = await panel.locator('article').nth(1).textContent()
        assert.ok(answer.includes(i ? '仅限兄弟标签' : 'OAK'))
        assert.ok(!answer.includes(i ? 'OAK' : '仅限兄弟标签'))
      }
    }
    const apply = async () => {
      await input.fill(mode === '--idle' ? '请按决定让主聊开新一轮' : '请按决定让主任务继续')
      await input.press('Enter')
    }
    if (!steering && mode !== '--idle') await input.fill('未发送的侧聊想法')
    await page.screenshot({ path: output + '/panel.png' })
    assert.equal(trace.events.filter(e => e.event === 'prompt.submit').length, 1)
    assert.ok(!trace.events.some(e => e.event === 'session.steer'))
    if (mode === '--lifecycle') {
      const dir = path.join(sandbox.hermesHome, 'desktop-plugins', 'side-chat')
      fs.renameSync(dir, sandbox.root + '/removed')
      await open('Reload desktop plugins')
      await panel.waitFor({ state: 'detached' })
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k')
      await search.fill(command)
      await delay(300)
      assert.equal(await page.getByText(command, { exact: true }).count(), 0)
      await page.keyboard.press('Escape')
      fs.renameSync(sandbox.root + '/removed', dir)
      await open('Reload desktop plugins')
      await open()
      await input.waitFor()
      assert.equal(await panel.count(), 1)
      assert.equal(await input.inputValue(), '未发送的侧聊想法')
      assert.equal(await panel.locator('article').count(), 4)
      const closeTab = () => page.getByText('Side Chat', { exact: true }).first().click({ button: 'middle' })
      const dialog = page.getByRole('dialog')
      const choose = name => dialog.getByRole('button', { name }).click({ timeout: 6000 })
      const action = name => panel.getByRole('button', { name }).click({ timeout: 6000 })
      const archive = /^(Archive|归档)$/
      const discard = /^(Discard|丢弃)$/
      await closeTab()
      await choose(/^(Cancel|取消)$/)
      assert.equal(await input.inputValue(), '未发送的侧聊想法')
      await closeTab()
      await choose(archive)
      await dialog.waitFor({ state: 'detached' })
      await open()
      await input.waitFor()
      assert.equal(await input.inputValue(), '')
      assert.equal(await panel.locator('article').count(), 0)
      await panel.locator('summary').first().click()
      await panel.locator('details details summary').click()
      await panel.getByText(/未发送的侧聊想法/).waitFor()
      await action(/^(Rename|重命名)$/)
      await dialog.getByRole('textbox').fill('OAK follow-up')
      await choose(/^(Save|保存)$/)
      await panel.getByText(/OAK follow-up/).waitFor()
      await input.fill('second draft')
      await action(/^(Resume|恢复)$/)
      await choose(/^(Resume|恢复)$/)
      assert.equal(await input.inputValue(), '未发送的侧聊想法')
      assert.equal(await panel.locator('article').count(), 4)
      const tabs = panel.getByRole('tab')
      assert.equal(await tabs.count(), 2)
      await tabs.first().click()
      assert.equal(await input.inputValue(), 'second draft')
      await tabs.first().press('F2')
      await dialog.getByRole('textbox').fill('Other task')
      await choose(/^(Save|保存)$/)
      assert.equal(await tabs.first().textContent(), 'Other task')
      await tabs.first().press('ArrowRight')
      assert.equal(await input.inputValue(), '未发送的侧聊想法')
      await action(/Close side chat OAK|关闭侧聊 OAK/)
      await choose(archive)
      assert.equal(await input.inputValue(), 'second draft')
      const summary = panel.locator('details details summary')
      if (!await summary.isVisible()) await panel.locator('summary').first().click()
      await summary.click()
      await action(/^(Delete|删除)$/)
      await choose(/^(Delete|删除)$/)
      await panel.locator('details details').waitFor({ state: 'detached' })
      await action(/^(New chat|新侧聊)$/)
      assert.equal(await tabs.count(), 2)
      assert.equal(await input.inputValue(), '')
      await panel.getByRole('button', { name: /Close side chat|关闭侧聊/ }).first().click()
      await choose(discard)
      assert.equal(await tabs.count(), 1)
      for (let i = 0; i < 6; i++) await action(/^(New chat|新侧聊)$/)
      await tabs.last().press('Home')
      assert.equal(await tabs.first().getAttribute('aria-selected'), 'true')
      await tabs.first().press('End')
      assert.equal(await tabs.last().getAttribute('aria-selected'), 'true')
      assert.ok(await panel.getByRole('tablist').evaluate(el => el.scrollWidth > el.clientWidth))
      await tabs.last().press('Delete')
      assert.equal(await tabs.count(), 6)
      assert.equal(await input.inputValue(), '')
      assert.equal(await panel.locator('article').count(), 0)
      await closeTab()
      await panel.waitFor({ state: 'detached' })
      const mainText = page.getByText('正在采集基线', { exact: false }).last()
      await delay(600)
      await mainText.evaluate(el => window.getSelection().selectAllChildren(el))
      assert.match(await page.evaluate(() => window.getSelection().toString()), /采集/)
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Alt+s' : 'Control+Alt+s')
      await input.waitFor({timeout:5000})
      assert.match(await panel.locator('blockquote').textContent({ timeout: 5000 }), /采集/)
      await action(/Remove reference|移除参考文字/)
      await closeTab()
      await panel.waitFor({ state: 'detached' })
      // The autoprune notice can cover the slash menu in a new Webapp home.
      const dismiss = page.getByRole('button', {name: /^(关闭通知|Dismiss notification)$/}).first()
      if (await dismiss.isVisible()) {
        await dismiss.click()
        await delay(350)
      }
      await h.composer(page).fill('/sid')
      await suggestion.waitFor({ timeout: 6000 })
      await page.screenshot({ path: output + '/menu.png' })
      await suggestion.click()
      if (!(await input.isVisible())) await h.composer(page).press('Enter')
      await input.waitFor({ timeout: 6000 })
      assert.equal(await input.inputValue(), '')
      await page.screenshot({ path: output + '/side.png' })
      await closeTab()
      await panel.waitFor({ state: 'detached' })
      await h.composer(page).fill('/side recall the count')
      await h.composer(page).press('Enter')
      await input.waitFor({ timeout: 6000 })
      assert.equal(await input.inputValue(), 'recall the count')
      assert.equal(trace.events.filter(e => e.event === 'prompt.submit').length, 1)
      assert.ok(!trace.events.some(e => e.event === 'session.steer'))
      await h.composer(page).fill(original)
      assert.equal(await h.composer(page).textContent(), original)
    }
    if (stopping) {
      if (mode === '--held') {
        await h.send(page, 'HOLD-CHECK', 'Control+Enter')
        await until(() => trace.events.filter(e => e.event === 'prompt.submit.ack').length === 2, 'queued input')
      }
      await page
        .locator('[data-slot="composer-root"]')
        .getByRole('button', { name: /^(Stop|停止)$/ })
        .first()
        .click()
      // Wait until the gateway handles Stop before allowing the model to finish.
      await until(() => trace.state.interruptAcknowledged, 'user stop acknowledgement')
      hold.open()
      await until(() => trace.events.some(e => e.event === 'message.complete'), 'stopped')
      assert.ok(!trace.events.some(e => e.event === 'session.steer'))
      if (mode === '--held') {
        await until(() => trace.state.held, 'held queue')
        await apply()
        await panel.getByText(/主队列已暂停|main queue is paused/).waitFor()
        await input.fill('未发送的侧聊想法')
        assert.equal(trace.events.filter(e => e.event === 'prompt.submit').length, 2)
        assert.equal(await panel.getByRole('button', { name: /开始主聊新一轮|Start a new turn/ }).count(), 0)
        await page.screenshot({ path: output + '/held.png' })
      }
      assert.equal(trace.events.filter(e => e.event === 'prompt.submit').length, mode === '--held' ? 2 : 1)
      assert.equal(trace.events.find(e => e.event === 'message.complete').outcome, 'cancelled')
      assert.equal(await input.inputValue(), '未发送的侧聊想法')
    } else {
      hold.open()
      if (steering) {
        await until(() => trace.events.some(e => e.event === 'tool.start'), 'tool start')
        await apply()
        if (!lost) {
          await panel
            .locator('summary')
            .filter({ hasText: /引导已接收 · 尚未确认采纳|Steer received · Adoption unconfirmed/ })
            .waitFor()
          assert.equal(await input.inputValue(), '')
        }
        await page
          .getByText(/B-DONE/)
          .first()
          .waitFor({ timeout: 15000 })
        await until(() => trace.events.some(e => e.outcome === 'completed'), 'steered completion')
        if (lost) {
          assert.ok(dropped)
          checkSteer(trace)
          await page.reload({ waitUntil: 'domcontentloaded', timeout: 35000 })
          // Portal can mount the composer behind its startup overlay. Wait for a real click target.
  await h.composer(page).click({ trial: true, timeout: 60000 })
          await page
            .getByText(/B-DONE/)
            .first()
            .waitFor()
          await open()
          await panel.getByText(/投递状态未知|Delivery uncertain/).waitFor()
          assert.ok((await panel.textContent()).includes(conclusion))
          await panel.getByRole('button', { name: /我已核对主会话|I checked/ }).click()
          assert.ok((await panel.textContent()).includes(conclusion))
          assert.equal(trace.events.filter(e => e.event === 'session.steer').length, 1)
          assert.equal(trace.events.filter(e => e.event === 'prompt.submit').length, 1)
        } else checkSteer(trace)
        await page.screenshot({ path: output + '/steered.png' })
      } else {
        await page
          .getByText(/A-DONE/)
          .first()
          .waitFor()
        if (mode === '--idle') {
          await until(() => trace.state.idle && trace.events.some(e => e.outcome === 'completed'), 'idle queue')
          await panel
            .locator('header')
            .getByText(/^(Idle|空闲)$/)
            .waitFor()
          // Enable the plugin on an existing idle session with no new session.info.
          const dir = path.join(sandbox.hermesHome, 'desktop-plugins', 'side-chat')
          fs.renameSync(dir, sandbox.root + '/disabled')
          await open('Reload desktop plugins')
          await panel.waitFor({ state: 'detached' })
          fs.renameSync(sandbox.root + '/disabled', dir)
          await open('Reload desktop plugins')
          await open()
          await input.waitFor()
          await apply()
          await page
            .getByText(/B-DONE/)
            .first()
            .waitFor()
          await until(() => trace.events.filter(e => e.outcome === 'completed').length === 2, 'idle completion')
          assert.equal(trace.events.filter(e => e.event === 'prompt.submit').length, 2)
        }
      }
      // Reloading drops the observed socket. Visible text can precede message.complete.
      await until(() => trace.events.some(e => e.outcome === 'completed'), 'A complete')
      if (mode === '--panel') {
        assert.equal(await h.composer(page).textContent(), original)
        await page.getByTestId('model-pill').click()
        await page.getByText('Mock Alternate', { exact: true }).first().click({ timeout: 6000 })
        await panel.locator('[data-side-model]').filter({ hasText: 'Mock Alternate' }).waitFor({ timeout: 6000 })
        assert.equal(await input.inputValue(), '未发送的侧聊想法')
        assert.equal(await h.composer(page).textContent(), original)
        await page.reload({ waitUntil: 'domcontentloaded', timeout: 35000 })
        // Portal can mount the composer behind its startup overlay. Wait for a real click target.
  await h.composer(page).click({ trial: true, timeout: 60000 })
        await page
          .getByText(/A-DONE/)
          .first()
          .waitFor({ timeout: 35000 })
        await open()
        await input.waitFor()
        assert.equal(await panel.locator('[data-side-model]').textContent(), 'Mock Alternate')
        assert.equal(await input.inputValue(), '未发送的侧聊想法')
        assert.equal(await panel.locator('article').count(), 4)
        assert.equal(trace.events.filter(e => e.event === 'prompt.submit').length, 1)
        assert.ok(!trace.events.some(e => e.event === 'session.steer'))
      }
      if (steering || mode === '--idle') {
        const review = provider.completions.filter(r => r.marker === 'draft')
        assert.equal(review.length, 1)
        assert.ok(!review[0].body.tools?.length)
        const payload = review[0].body.messages.at(-1).content
        for (const snippet of ['OAK', '主要风险', '预热不足', '请按决定']) assert.ok(payload.includes(snippet))
        const request = provider.completions.find(r => r.marker === 'U2-test')
        const content = request.body.messages.map(m => JSON.stringify(m.content)).join('\n')
        assert.equal(content.split('[Side Chat] ' + conclusion).length, 2)
        assert.doesNotMatch(content, /主要风险|基线代号|预热不足|Reply context|Synthesize the agreed next step/)
        if (steering)
          assert.ok(
            request.body.messages.some(m => m.role === 'tool' && JSON.stringify(m.content).includes('sidechat-check'))
          )
      }
      assert.ok(!trace.events.some(e => e.event === 'session.interrupt'))
    }
    assert.deepEqual(trace.faults, [])
    if (mode !== '--panel' && !lost) assert.equal(await h.composer(page).textContent(), original)
    const main = provider.completions.filter(r => r.marker?.startsWith('U'))
    if (!stopping) assert.ok(main.every(r => r.finished && !r.aborted))
    assert.deepEqual(
      main.map(r => r.marker),
      steering || mode === '--idle' ? ['U1-test', 'U2-test'] : ['U1-test']
    )
    const report = {
      ...base(),
      model: 'scripted mock-model',
      ...(layouts.length ? { layouts, focusToggle: true, isolatedReplies: true, modelFollow: true } : {}),
      draftPreserved: original && !lost ? true : null,
      ...(lost ? { dropped, lockRestored: true } : {}),
      modelRequests: main.map(r => r.marker),
      sideRequests: provider.completions
        .filter(r => ['side', 'follow', 'apply', 'draft', 'sibling'].includes(r.marker))
        .map(r => r.marker),
      ...(mode === '--lifecycle' ? { archiveActions: true, selection: true, slash: true, menu: true, busySlashEnter: true } : {}),
      conclusionOnly: steering || mode === '--idle'
    }
    fs.writeFileSync(output + '/result.json', JSON.stringify(report, null, 2) + '\n')
    console.log('evidence', path.basename(output))
  }
  provider.check?.()
  if (trace.faults.length) throw Error('unexpected wire events')
  for (const row of provider.requests ?? []) if (row.retry) validateReplacement(row)
} catch (e) {
  failure = e
  try { provider.check?.() } catch (cause) { failure = cause }
  if (stage === 'portal' && e.name === 'TimeoutError' && /onboarding/.test(e.message))
    failure = issue('hermes', 'startup-overlay')
  if (stage === 'webapp') failure = issue('hermes', 'webapp-startup')
  if (page) {
    console.log(trace?.events, trace?.state.replies)
    console.log('Failed step. See local failure.png in', path.basename(output))
    await page.screenshot({ path: output + '/failure.png', timeout: 5000 }).catch(() => {})
  }
  throw e
} finally {
  const retries = (provider.requests ?? []).filter(r => r.retry).map(r => r.retry)
  const status = outcome({failure, trace, retries, injected: injectedControl})
  const attempt = {
    id: path.basename(output), plugin: digest, scenario: mode.slice(2),
    variant: variant || (['--real','--control'].includes(mode) ? process.argv[3] : ''),
    model: real ? provider.model : 'scripted', injected: injectedControl,
    stage, ms: Date.now() - started, retries, ...status,
    ...(process.env.SIDECHAT_ROUND ? {round: Number(process.env.SIDECHAT_ROUND)} : {}),
    ...(scenario === cases.partial && process.env.SIDECHAT_FIXED_SUBTOTAL === '1' ? {fixedSubtotal:true} : {}),
    steers: trace?.events.filter(e => e.event === 'session.steer').length ?? 0,
    receipts: trace?.events.filter(e => e.event === 'session.steer.ack').length ?? 0
  }
  scenario?.progress?.open()
  scenario?.redo?.open()
  scenario?.discussionGate?.open()
  scenario?.finish?.open()
  release.open()
  hold.open()
  try {
    await page?.close()
    await browser?.close()
  } finally {
    const stop = cli('gateway', 'stop', '--yes')
    await provider.close()
    if (stop.status !== 0) console.warn('Check sandbox shutdown', stop.status)
    sandbox.cleanup()
    fs.writeFileSync(output + '/attempt.json', JSON.stringify(attempt, null, 2) + '\n')
    console.log('attempt', attempt.id, status.owner, status.reason)
  }
}
