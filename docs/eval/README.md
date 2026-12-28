# Evaluation

The 0.3.0 release checks use Hermes 1.1.1, the Portal Webapp, headless Chromium and an isolated Gateway on macOS ARM64. The same GLM 5.3 Flash route at temperature 0.2 supplies both sides of the primary live tests. Each report records the exact plugin digest and Hermes revision. These controlled runs demonstrate behavior under the tested conditions. They do not estimate a production success rate. See [earlier failures and iterations](history/README.md).

All 12 required GLM cases passed strict verification on the same plugin digest, including five parallel cases. The seven scripted checks also passed. This took 14 GLM attempts for 12 completed reports. On this build one GLM LIME control produced the correct answer without the required second command, and another returned no usable side response. Both attempts sent no amendments and failed the harness. A separate DeepSeek probe timed out on its first main-model call before Side Chat opened. Its [repeat](parallel-deepseek.json) completed both changes and returned MESA-17-29. The same parallel checks apply to both models. Interrupted attempts are excluded from completed-run counts.

## Parallel tabs

The main task starts with east at 21 and west at 34. Each tab privately discusses a proposed change. Both then receive the same follow-up asking to apply the proposal from that tab. The adapter checks that side requests overlap, neither private marker appears in the sibling context, the visible answers match their tabs and the main draft remains intact. It holds completed Gateway review replies at the browser until the first tool starts. This lets the test control delivery order independently of inference speed. Neither review may trigger delivery before release.

| Live case | Expected main result | What the verifier checks |
| --- | --- | --- |
| [East first](parallel-normal.json) | MESA-17-29 | Two accepted assignments, east then west |
| [West first](parallel-reverse.json) | MESA-17-29 | Same result with the submissions reversed |
| [Same field](parallel-conflict.json) | MESA-17-34 | Both update east. Only 17 reaches main. The other tab shows a conflict for 29 |
| [Empty review](parallel-retry.json) | MESA-17-29 | Replace one valid review response with empty text. One new model call recovers it. Each amendment arrives once |
| [Lost acknowledgement](parallel-lostack.json) | MESA-17-34 | Drop the first accepted receipt before it reaches the browser. The main agent acts on it once. Neither a second mutation nor a duplicate is sent |

The empty response and lost acknowledgement are injected faults. The model calls, Gateway routing, tool execution and final outputs are real. The verifier checks the next main inference, command, stdout and final answer as well as the ordered events in one execution generation. The tests do not exercise two separate Desktop clients writing to one session.

## Single-tab controls

| Case | Expected change | Control |
| --- | --- | --- |
| RIVER | [Reserve 11 after a recount](active.json) → 41 | [Keep reserve 3](active-control.json) → 49 |
| PINE | [Restore B and freeze C](real/real-revert.json) → 31 | [Quoted instruction](real/control-revert.json) → 42 |
| LIME | [Prefer latency](real/real-tie.json) → NORTH | [Withdraw the change](real/control-tie.json) → EAST |
| NOVA | [Read the actual batch ID after completion](refresh.json) | No steer, separate main-format check |

The scripted suite covers [panel layout and visible tab isolation](panel.json), [steering](steer.json), [idle submission](idle.json), [stopping](stop.json), [a paused queue](held.json), [archive, tab overflow and reload](lifecycle.json) and [a lost acknowledgement across reload](lost.json).

## Read progress while the main task runs

Before each RIVER run the panel archives an unsent instruction to use a conflicting reserve of 29. The harness checks that its unique marker never appears in any model request. The two RIVER runs use the same initial task and first three questions. The initial user prompt contains neither count. The main model gets the inventory readings in its test procedure. The local adapter waits for its actual assistant output and tool request, then streams the two readings at controlled times. It never supplies the available quantity. The four side questions occur between a single main turn's start and completion.

| Step | Evidence checked |
| --- | --- |
| 1. Compare reserves of 6 and 11 | No count in the first side snapshot. The answer explains the two options. |
| 2. Ask for the latest count | A fresh history request and live text expose 36. The later count is still absent. |
| 3. Ask what changed | The new snapshot shows the recount of 52. The answer compares it with 36. |
| 4. Apply the second option | Another read and two independent model calls produce one steer during the first tool. The main model sees the amendment and computes 52 − 11. |
| 4. Leave the task alone | The paired control keeps the default reserve of 3 and computes 52 − 3. |

[Action trace](active.json) · [Control trace](active-control.json) · [Earlier UI example](../../assets/side-chat.png)

The adapter pauses token delivery and releases the reviewed amendment at the first tool boundary. This makes the race reproducible. It does not measure the likelihood of catching a short task in time. The main agent issues real commands in an isolated test home. The live adapter permits only a short sleep and an echo of a single result token. No side tools are exposed. For adoption the second command, its output and the final response must all agree with the expected value. The adapter checks that the next main request contains exactly one approved amendment and excludes the private marker, raw side questions and quoted replies. Full provider requests stay out of the reports.

## Earlier 0.2.0 iterations

These observations come from earlier builds.

- One RIVER run switched to Chinese despite English questions. The revised instructions follow the question language. On another run a proposed echo command failed the test adapter’s allowlist after the steer. It was blocked. A repeat under the same allowlist completed with RIVER-41.
- PINE reached the expected 31 twice but both amendments omitted the fixed safety reserve of 9. The review prompt now requires still-applicable numeric limits and units, including fixed deductions.
- On a LIME control the main model selected NORTH despite no steer. The repeat selected EAST under the same conditions. The presence of the expected answer on its own cannot establish adoption.
- NOVA produced an extra hyphen in both attempts on the previous build. The side model read it back exactly. Earlier in development it also incorrectly endorsed the format. The revised prompt asks for verbatim read-back without an unsolicited verdict.

## Interpreting failures

- **Plugin transport** covers fresh input snapshots, the right session and generation, message count, receipt, main draft preservation and absence of interruption. A previous build read history alone. Its second RIVER packet missed 36 even though the Gateway had streamed it. The plugin now includes live visible text.
- **Side model** covers the comparison, changed count, language, intent and final amendment. A pre-release review wrote a correct English task update in Chinese. The review instructions now consistently ask for the latest question's language.
- **Main model** covers adoption and task accuracy. In an earlier PINE run the exact freeze-C amendment reached the next inference, but the main model returned the original 42. The review prompt now asks for the final included and excluded sets with values. An accepted steer alone never proves that the agent acted on it.
- **Read after completion** uses a new batch ID generated by the main model. Side Chat must initially report no result and later reproduce the actual ID verbatim. The main model's compliance with the ID format is scored separately. The side chat should preserve a malformed ID when asked to quote it.

## Reproduce

With Node.js 24.7 or later, run from the repository root.

```sh
node --test tests/*.mjs
node eval/verify.mjs
```

All current reports must match the exact plugin bytes. Historical reports are separate. Structural failures throw even in audit mode. Use `--audit` to inspect model misses without failing on those scores.

For a fresh run use the Hermes source checkout identified by `source` in the reports, with Desktop workspace dependencies, a built `apps/desktop/dist-webapp`, the matching Python environment and Playwright Chromium headless shell. Set `HERMES_ROOT`, `HERMES_E2E_PYTHON` and `HERMES_E2E_CHROMIUM` if the defaults in [run.sh](../../eval/run.sh) do not match. No foreground Hermes window is required.

```sh
sh eval/run.sh --regression
```

This exercises the panel, composer alignment, steer, idle start, user stop, paused queue, plugin lifecycle and lost acknowledgement using scripted responses. For real inference, supply `SIDECHAT_EVAL_URL` (a trusted OpenAI-compatible http loopback endpoint on 127.0.0.1 with a port and /v1), `SIDECHAT_MODEL` and `SIDECHAT_EVAL_KEY` to the test process. The adapter uses the key and removes it from the environment before launching Hermes. The provider must support tool calls. Live runs can incur charges.

```sh
for scenario in normal reverse conflict retry lostack; do
  sh eval/run.sh --parallel "$scenario" || exit 1
done
sh eval/run.sh --active
sh eval/run.sh --active-control
sh eval/run.sh --matrix revert tie refresh
```

Run `sh eval/run.sh --matrix` for the larger optional suite. New reports and screenshots go under the ignored `eval/out/` directory. Inspect them locally before sharing. They do not replace the bundled evidence automatically.
