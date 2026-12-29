# Test Side Chat

The unit tests use synthetic inputs and run without Hermes, credentials or saved evaluation files.

With Node.js 24.7 or later, run from the repository root.

```sh
node --test tests/*.mjs
```

## Headless Portal checks

Use a local Hermes source checkout with Desktop workspace dependencies, a built `apps/desktop/dist-webapp`, the matching Python environment and Playwright Chromium headless shell. Set `HERMES_ROOT`, `HERMES_E2E_PYTHON` and `HERMES_E2E_CHROMIUM` if the defaults in [run.sh](run.sh) do not match. No foreground Hermes window is required.

```sh
sh eval/run.sh --regression
```

This exercises the panel, composer alignment, steer, idle start, user stop, paused queue, plugin lifecycle and lost acknowledgement using scripted responses. For real inference, supply `SIDECHAT_EVAL_URL` (a trusted OpenAI-compatible http loopback endpoint on 127.0.0.1 with a port and /v1), `SIDECHAT_MODEL` and `SIDECHAT_EVAL_KEY` to the test process. The adapter uses the key and removes it from the environment before launching Hermes. The provider must support tool calls. Live runs can incur charges.

```sh
for scenario in normal reverse conflict retry lostack; do
  sh eval/run.sh --parallel "$scenario" || exit 1
done
sh eval/run.sh --queue
sh eval/run.sh --context
sh eval/run.sh --cancel
sh eval/run.sh --active
sh eval/run.sh --active-control
sh eval/run.sh --active-gap
sh eval/run.sh --active-discuss
sh eval/run.sh --active-race
sh eval/run.sh --active-schema
sh eval/run.sh --active-recovery
sh eval/run.sh --active-broken
sh eval/run.sh --active-label
sh eval/run.sh --active-unknown
sh eval/run.sh --real partial
sh eval/run.sh --active-ignore
sh eval/run.sh --matrix revert tie refresh
```

For the independent runs, set `SIDECHAT_MODEL` to the second model and repeat the commands for `--parallel normal`, `--active-discuss`, `--active-race`, `--active-schema`, `--active-recovery`, `--active-broken`, `--active-ignore`, `--active-unknown` and `--real revert`. Run the fixed subtotal control with `SIDECHAT_FIXED_SUBTOTAL=1 sh eval/run.sh --real partial`. For the switch probe, restore the primary model, set `SIDECHAT_ALT_MODEL` to the second model on the same endpoint and run `sh eval/run.sh --parallel models`. Use model IDs that the endpoint returns unchanged.

Run `sh eval/run.sh --matrix` for the larger optional suite. Each process creates its own output directory to avoid collisions during parallel runs. Reports and screenshots go under the ignored `eval/out/` directory. Inspect them locally before sharing. Keep generated reports, screenshots and logs out of Git and release archives.

### Repeat a fixed batch

Run `sh eval/run.sh --stability` for each configured model. Set `SIDECHAT_FIXED_SUBTOTAL=1` for the independent DeepSeek subtotal control. Each batch runs three rounds of the review race, discussion race, subtotal audit and parallel delivery. Preserve the log even if the command exits nonzero. Pass the exact output directories listed on the log's `attempt` lines to `node eval/stability.mjs` to produce a JSON ledger. Include failed directories. The checker rejects duplicate IDs, mixed builds, incomplete rounds, extra reruns in a round, failed scenarios and mismatched receipts. Run injected controls separately.

### Verify local evidence

`node eval/verify.mjs` checks a prepared local suite under `eval/out/reports/`. To use another directory, set `SIDECHAT_REPORTS`. A fresh clone contains only the test code. Run the unit tests above if you have no saved reports.

Copy each selected run's `result.json` into the report directory under its scenario name without the leading dashes. Append the variant for parallel runs, as in `parallel-normal.json`. Put real and control cases under `real/`, as in `real/real-revert.json` and `real/control-revert.json`. Append `-deepseek` to the independent model's case names and use `parallel-deepseek.json` for its parallel run. Store the two models' combined stability ledger as `stability.json`. Pass optional historical ledger paths as additional arguments to check for duplicate attempts. The verifier checks plugin digests and the Hermes revision across the suite. The `--audit` flag allows inspection of model scores while keeping structural checks strict.
