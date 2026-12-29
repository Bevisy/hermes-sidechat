# Version 0.4 development

- **Plugin bug.** The first Queue run incorrectly counted the current admission as waiting work. The plugin blocked delivery. The guard now distinguishes the running generation from queued or transferring rows. The [Queue run](../queue.json) checks a separate second turn.
- **Model limitations.** On a development build, DeepSeek described the west change in free text and the field lock blocked it. Main executed MESA-17-34. A mixed-model experiment used a longer field label absent from the user's side messages. Only the west change reached main, yielding MESA-21-29. The revised instructions ask for the common field label verbatim. The plugin still declines an assignment that it cannot ground. Another model shortened the label to a single character. The main result was correct but that run failed strict format checking. A model can still choose an ambiguous field or omit a unit.
- **Harness failures.** One scripted panel reload closed the observed socket before its completion event. The harness now awaits completion first. A cancellation check compared a missing property to an explicit undefined value. The actual wire message had no API suffix. The fixed assertion checks the value and the subsequent model input. A mixed-route test originally released the east response first without accounting for its extra asynchronous detach. Releasing west first gives a deterministic order.
- **Compatibility.** The legacy Python registration appeared in the native menu but failed the public SDK admission check. The shipped component uses a Plugin command declaration. The Context guard uses a composer contribution to check session ownership without inspecting Hermes markup.

## Version 0.4.0 candidate 48f22f8

- **Synthesis.** In the [first PINE run](48f22f8/real-revert.json), the proposal named the nine-unit safety stock but the independent review shortened it to “other rules unchanged”. The running agent used the right reserve and returned 31. The evaluator still rejected the missing numeric constraint.
- **Main model.** In two RIVER interventions the steer was acknowledged. The next terminal request began with echo but failed the test adapter's command allowlist. Both commands were blocked before execution. The test procedure now specifies that echo takes one literal token and that the model must do arithmetic before calling the tool. The allowlist, scoring and user inputs are unchanged. Both intervention and control were rerun.
- **Identifier format.** The first NOVA result omitted its prefix. Side Chat read back the actual value, but the main task failed its format check. The next main tool request fell outside the command allowlist and was blocked. On the [third attempt](../refresh.json), main generated `NOVA-QXRM417` and Side Chat read it back exactly without sending anything.
- **Harness.** One panel run switched the model and preserved both drafts, then timed out waiting for the Portal transcript to reload. The reload check now allows the same 35 seconds as startup and also verifies the selected model after reload.

## Inherited model label

The initial layout run checked the default model at two widths. The first attempt to exercise a main model change timed out before selection. The scripted provider's models endpoint listed only its default ID, even with two models in the temporary configuration. The panel fixture now exposes the second configured model in the menu response. No selection event, model change, or label is simulated. The [repeat](../panel.json) followed the main model and preserved both drafts.

In the first live run with the label (`67bf1b4`), GLM returned an extra `goal: null` field on a LIME discussion. The plugin rejected it without sending. A DeepSeek screenshot showed the empty Chinese placeholder wrapping to a second line. The placeholder is now shorter and stays on one line while empty. The new east-first GLM and DeepSeek runs check matching input heights as well as model names.

## Portal Stop and slash commands

On Hermes 1.1.1 (`4f198968`), hold the first streamed reply open in a disposable session. Type the command, then either press Enter or click the square Stop control once. Record browser click and submit events alongside the WebSocket methods. A stopped run is intentional in the click control.

| Installed plugin | Input | Action | Result |
| --- | --- | --- | --- |
| 0.3.0 | `/side` | Enter | Side Chat opened. Generation 1 completed. |
| 0.4.0 candidate | `/side` | Enter to complete, then Enter | Side Chat opened. Generation 1 completed. |
| Both versions, tested separately | `/side` | Stop | `session.interrupt` preceded the form submit and `session.history`. Side Chat opened. Generation 1 was cancelled. |
| No Side Chat plugin | `/help` | Stop | The click targeted Stop (`type=button`). After `session.interrupt`, the form submitted from Send (`type=submit`). Generation 1 was cancelled. |

Portal reuses the primary control when it switches from Stop to Send. The plugin's composer middleware can consume a submitted command, but cannot cancel a prior stop. An upstream regression test should check that Stop with a nonempty draft cancels exactly once, keeps the draft and never submits it. Enter must still dispatch the slash command without stopping the task.

## Menu guidance and keyboard checks

The Gateway entry point changed to `4439be6` to show Enter in the command description. A separate test with the installed 0.3.0 script and no Gateway entry point used one Enter during streaming and again in a separate run during a five-second terminal command. The main Stop control remained visible and the side header reported Running. Both tasks completed without any extra submissions.

In the updated live NOVA check, the initial main model skipped the echo step. The next two runs generated `NOVA-KPQX-482` and `NOVA-TEST-123` with an extra hyphen. Side Chat read both identifiers correctly. A fourth attempt skipped the initial sleep and ended before the panel could open. The test procedure now describes identifier generation directly instead of using the arithmetic task instructions. The user prompt, command requirements and strict format check are unchanged. The [passing run](../refresh.json) read the final value exactly. The first private response misspelled the prefix as NOVVA.

In one scripted lost-receipt run, the palette opened without Side Chat in its initial results after a reload. The main task had already completed. The harness now searches for the command by name. The lost-receipt, lifecycle, layout and idle checks passed on repeat.

## Earlier release candidate 853b681

The [first NOVA run](853b681/refresh.json) returned `NOVA-QXRT-742`. The main model inserted an extra hyphen. Side Chat correctly read the malformed identifier on the second request and made no change. Strict verification rejects the main format. In the first Queue run, main reported both correct quantities in sequence but skipped the required echo command. The harness rejected that attempt. A scripted steer test also timed out waiting for the initial main prompt under load, before any side question. The scripted harness now allows 35 seconds for startup events. Another attempt to exercise a lost acknowledgement failed before the panel opened because main requested echo as its first tool. In one conflict attempt the side model added an unsupported confidence field. The plugin rejected the malformed proposal. The harness now detects unexpected proposal fields in background tabs before waiting for both reviews.

## Earlier P2 runs

The previous local candidate `60d204a` used two different plugin digests. Its report files keep those original digests. They are historical evidence, separate from release verification.

- [Two deliveries](60d204a/parallel.json) reached the main model. The first instruction repeated the old west count. The initial [DeepSeek run](60d204a/parallel-initial.json) succeeded, but a [partial run](60d204a/parallel-partial.json) delivered only the west change.
- [PINE](60d204a/real-revert.json) forwarded a side-only instruction. Execution still produced 31.
- [LIME](60d204a/control-tie.json) and its [first control](60d204a/control-tie-initial.json) selected NORTH without a steer. [NOVA](60d204a/refresh.json) generated a second hyphen. These are main-model failures.

During development, one plugin comparison rejected 17件 because the side message contained 17 件. The corrected comparison ignores whitespace and checks digit boundaries. The first RIVER assessment expected only the first 800 characters while the plugin supplies the first 399 and last 400 around an ellipsis. The evaluator now checks that exact window. An intermediate RIVER reviewer repeated an obsolete inventory reading. The updated review asks for the new rule and fixed constraints only.

In other exploratory runs, a missing review, a malformed GLM reply and a DeepSeek request with no usable reply prevented delivery. The main model sometimes requested commands outside the evaluation allowlist. The harness refused those calls. An unrelated notification also delayed screenshot capture after a completed conflict run. The harness now leaves host notifications alone. These interrupted attempts are not part of the completed release reports.
