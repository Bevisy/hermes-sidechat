# Evaluation

These are small, controlled integration tests on macOS ARM64 with Hermes 1.1.1, Portal Webapp, headless Chromium and a real Gateway. The JSON reports identify the Hermes commit, plugin SHA-256 and model. The current parallel run used GLM 5.3 Flash for both conversations at temperature 0.2. Seven scripted tests also used this build. The other live comparisons used DeepSeek V4.1 Flash at temperature 0.2 on an earlier P2 build. The only plugin change since those comparisons assigns a separate rendering key to each tab's message list. The results cover this setup only.

## Evidence for 0.3.0

| Test | Main result | What reached the main task |
| --- | --- | --- |
| [MESA parallel](parallel.json) | MESA-17-29 | Two independent changes during one main tool call |
| [MESA earlier](parallel-initial.json) | MESA-17-29 | Both changes reached the same turn |
| [MESA partial](parallel-partial.json) | MESA-21-29 | West arrived, east had no receipt |
| [RIVER control](active-control.json) | RIVER-49 | No change after four questions |
| [RIVER change](active.json) | RIVER-41 | One amendment using the second reserve option |
| [PINE control](real/control-revert.json) | PINE-42 | No change in response to a quoted instruction |
| [PINE change](real/real-revert.json) | PINE-31 | One amendment keeping B available and freezing C |
| [LIME control](real/control-tie.json) | LIME-NORTH twice | No steer after the user withdrew a change |
| [LIME change](real/real-tie.json) | LIME-NORTH | One amendment to prioritize latency, breaking ties by price |
| [NOVA follow-up](refresh.json) | NOVA-QKZD-482 | No change during or after the turn |

In a [partial run](parallel-partial.json), both model reviews eventually generated valid changes. Only the west change reached the main agent. No east receipt appeared. That run did not record the Gateway replies to the reviews, so the point of loss remains uncertain. The harness now requires both Gateway replies before releasing the pair.

The release checks count model errors even when the plugin delivered correctly.

- Both LIME controls selected NORTH instead of EAST without any steer. This pair cannot establish a causal effect from the final selection alone. The verifier also checks what reached the next inference.
- PINE executed the correct change. The side reviewer also forwarded an unnecessary instruction about not calculating the result in the explanation. The scope check failed.
- NOVA generated an extra hyphen. Side Chat repeated the exact ID as requested. The verifier checks the main format independently of the read-back.

The [lifecycle test](lifecycle.json) keeps a draft through a plugin reload, closes the actual Portal tab, keeps the archive and opens a blank chat on the same parent. It checks resuming as a sibling, preserving the other draft, renaming with F2, closing an inactive tab, navigating seven tabs in an overflowing strip, deleting with the keyboard, selecting streamed text and routing a /side draft without a main submission. Unit tests check that a delayed reply cannot repopulate the next chat, that new model inputs exclude archived text, and that uncertain delivery still blocks another send.

The [idle test](idle.json) unloads and reloads the plugin after the main task completes. It checks that the restored panel can start one requested turn without waiting for the user to send another main message.

The [panel test](panel.json) measured both one-line composers at y=793–847 with a 12 px corner radius at 1440×900. At 1280×760 the main toolbar wraps and both composers end at y=707. The other scripted runs cover [steering](steer.json), [idle submission](idle.json), [stopping](stop.json), [a paused queue](held.json), [reload](lifecycle.json) and [a lost receipt](lost.json).

## Parallel tabs

A DeepSeek run exposed a stale answer on screen after switching tabs. The replies returned by the model were distinct. The fix remounts the message list on a tab change. The scripted panel test now switches three times and checks each visible answer. An idle reload timed out once and passed on repeat.

After the fix, two DeepSeek attempts stopped during review. One confirmed a missing Gateway result. Requesting disabled thinking on the other did not resolve the issue. The GLM run passed both review and delivery checks. Its east amendment repeated the old west count despite the single-region request. The main model applied both changes in the observed order. Reversing their order could change the outcome.

Two overlapping requests discuss changing the east and west counts independently. Both follow-ups use the same wording and rely on the originating tab to resolve the proposed value. The harness checks the actual side requests for cross-tab markers, holds both reviews until the main tool starts, then verifies two ordered receipts, the next main request, command, stdout and final answer. Neither private marker may appear in the main request. The controlled timing tests concurrent delivery during a running turn. It does not measure how often a short task finishes before a review.

An early MESA run timed out before delivery. The next run used a longer adapter deadline and a narrower instruction to preserve unrelated fields. Two further MESA attempts failed during review, including one run in isolation. The original harness held both model responses inside the Gateway timeout until the slower model finished. The parallel harness now delays the completed Gateway replies at the browser boundary. This preserves simultaneous release without consuming a faster request's model timeout. Two LIME attempts also stopped without delivery. Hermes 1.1.1 uses a 60-second default timeout for one-shot inference. Raising a client deadline cannot remove that limit. Run unrelated scenarios sequentially when the model is under load.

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
node eval/verify.mjs --audit
```

The verifier checks the current parallel and scripted reports against the exact plugin bytes. It checks the historical model comparisons against the pinned pre-fix SHA-256. Structural failures throw even in audit mode. Omit `--audit` to fail on model misses too.

For a fresh run use the Hermes source checkout identified by `source` in the reports, with Desktop workspace dependencies, a built `apps/desktop/dist-webapp`, the matching Python environment and Playwright Chromium headless shell. Set `HERMES_ROOT`, `HERMES_E2E_PYTHON` and `HERMES_E2E_CHROMIUM` if the defaults in [run.sh](../../eval/run.sh) do not match. No foreground Hermes window is required.

```sh
sh eval/run.sh --regression
```

This exercises the panel, composer alignment, steer, idle start, user stop, paused queue, plugin lifecycle and lost acknowledgement using scripted responses. For real inference, supply `SIDECHAT_EVAL_URL` (a trusted OpenAI-compatible http loopback endpoint on 127.0.0.1 with a port and /v1), `SIDECHAT_MODEL` and `SIDECHAT_EVAL_KEY` to the test process. The adapter uses the key and removes it from the environment before launching Hermes. The provider must support tool calls. Live runs can incur charges.

```sh
sh eval/run.sh --parallel
sh eval/run.sh --active
sh eval/run.sh --active-control
sh eval/run.sh --matrix revert tie refresh
```

Run `sh eval/run.sh --matrix` for the larger optional suite. New reports and screenshots go under the ignored `eval/out/` directory. Inspect them locally before sharing. They do not replace the bundled evidence automatically.
