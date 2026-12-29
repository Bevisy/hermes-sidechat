# Side Chat design

A user can ask how a running task is going, compare alternatives, and decide later. The main chat continues during discussion. The side panel has a single composer and uses the host's message renderer, keyboard focus handling, copy control and theme. Its stop control discards a side reply locally. It sends no command to stop the main task.

## Side chat lifetime

The [Codex CLI guide](https://learn.chatgpt.com/docs/developer-commands?surface=cli) describes temporary side chats and an optional saved workspace. The comparison below uses [Codex at 8eb11e410](https://github.com/openai/codex/tree/8eb11e410dab255ba2cb9ab4545b73e4805a3e1a/codex-rs). These are TUI behaviors. Desktop clients can differ.

| Decision | Codex reference | Hermes Side Chat |
| --- | --- | --- |
| Open | [Temporary and saved modes](https://github.com/openai/codex/blob/8eb11e410dab255ba2cb9ab4545b73e4805a3e1a/codex-rs/tui/src/app/side.rs#L904-L971) can create or resume a conversation. | Opening an already visible panel focuses it. After closing the tab, opening it starts fresh even on the same main chat. |
| Hide | [Hide returns focus to the parent](https://github.com/openai/codex/blob/8eb11e410dab255ba2cb9ab4545b73e4805a3e1a/codex-rs/tui/src/app/side.rs#L616-L644). | Switching tabs, collapsing the sidebar and reloading the plugin preserve unfinished work. |
| Close | [Archive confirmation](https://github.com/openai/codex/pull/67749) and [failure handling](https://github.com/openai/codex/blob/8eb11e410dab255ba2cb9ab4545b73e4805a3e1a/codex-rs/tui/src/app/tests/side_chat_policy_tests.rs#L174) depend on the mode. | Hermes calls the plugin after removing the tab. Reopen the workspace for a native dialog before changing stored data. Archive saves the discussion, Discard drops it, and Cancel keeps it open. A failed write preserves the current conversation. |
| Context | [Parent context is reference material](https://github.com/openai/codex/blob/8eb11e410dab255ba2cb9ab4545b73e4805a3e1a/codex-rs/context-fragments/src/side_conversation.rs#L12). | Read the live main chat on each question. Never include archived side messages, drafts or receipts in a model request. Only the current user request can authorize a change. |

The [OpenAI changelog](https://learn.chatgpt.com/docs/changelog) describes asking about selected text and multiple saved tabs. Hermes uses a shortcut for selected text, the composer context menu for draft text and composer middleware for `/side`. A selection is a visible, removable reference of up to 2,000 characters. It may come from a streamed reply before that text reaches session history. Selecting text does not run inference. The latest side question must request any change. The scrollable tab strip follows the [Codex tab layout](https://github.com/openai/codex/blob/8eb11e410dab255ba2cb9ab4545b73e4805a3e1a/codex-rs/tui/src/app/snapshots/codex_tui__app__tests__side_chat_tabs.snap). All tabs are siblings of the same main chat. A /side question opens a sibling when the current tab has content.

Each active discussion has a UUID independent of the parent. Legacy conversations receive an ID on the next write. Local storage groups the selected ID, open discussions and up to ten archives under the connection, profile and stored parent ID. Switching the live session preserves the durable identity. Resume moves the selected archive into a new tab in one write. Rename and delete address an archive by ID. A full archive requires an explicit deletion before adding another discussion.

Each tab makes independent model calls. Only its own history, reference and most recent amendment can supplement the shared main context. After review, deliveries wait for the previous receipt and recheck the main turn before sending. The plugin does not merge potentially conflicting instructions. Background answers update the originating tab.

Closing an individual tab drops its pending answer. Closing the entire panel asks about each nonempty discussion. A lost receipt still blocks delivery after a new chat, restore, discard or reload. This lock belongs to the parent. A request already in flight cannot be recalled.

## Reading the current task

The panel follows the focused connection, profile, stored conversation and live session. Drafts, messages and receipts belong to the first three. Delivery also requires the same live session, socket and execution state.

If Side Chat was enabled after opening a conversation, the initial status event may already have passed. On the first question without a current socket snapshot, the plugin requests `session.resume` with `omit_messages`. It checks the session identity and queue before delivery. A newer live event takes precedence.

Every side question requests `session.history`. During a turn Hermes can display progress before that history contains it. Side Chat also observes `message.delta` and `message.interim` on the same execution. The latest segment is kept in memory. Contiguous UTF-16 offsets prevent a duplicate chunk or a missing prefix from being spliced into the text. A complete interim message can replace its streamed segment. A new generation, idle transition or replay gap invalidates the live view. Replayed events and mismatched routes are ignored.

Only visible user and assistant text is eligible. History rows with tool identifiers, hidden flags or display kinds are skipped. Common secret patterns and reasoning tags are filtered before truncation. A live segment over 32,768 UTF-16 units is dropped. The model receives the first visible user goal, up to six recent main messages including the latest live text when available, up to six recent side messages, the last sent amendment and the current question. Recent excerpts use at most 800 UTF-16 units, keeping the head and tail of long messages. The live excerpt uses the tail. Up to four older excerpts per conversation are selected by matching words and Chinese character pairs from the question, with extra weight for initial messages when requested. Each older excerpt is bounded to 1,000 units and presented in chronological order. This lexical search can miss paraphrases and text outside the available history.

A snapshot describes the moment of the question. Progress can change during inference. When no usable main history is available, discussion remains possible and delivery is blocked.

## From conversation to action

1. A tool-free `llm.oneshot` call chooses discussion, Steer, Queue, Context, cancellation of a pending note, or an immediate start while idle. The latest side question is the only source of authority. The other text is untrusted reference material.
2. Discussion and local cancellation end here. A proposed delivery requires a second call with the same context and without the first response. It must independently agree on the action and write a self-contained amendment. Plain text responses stay in the side chat. Malformed actions, suspected secrets and detected repeats are blocked.
3. Before delivery, check the route, turn identity, queue, busy state, storage and active goal. Save an unresolved marker before a mutating Gateway request. Never send while another receipt is uncertain.
4. A correction to the remaining steps of the current task takes priority over Queue, even if the user asks to keep the current work running. For such an authorized change, call `session.steer` with its execution generation. For an explicit request to start a new turn while idle, use `prompt.submit` with a new submission ID and an empty, unpaused queue. Neither path uses quoted replies. The original main composer is left intact.
5. Match the receipt to the submitted text and generation or the submission and session IDs. Label Steer receipts as received with adoption unconfirmed. Mark queued work and new turns as unverified until the user can check the main chat. A lost or ambiguous receipt requires the user to check the main chat. There is no automatic retry or conversion of a stale steer to a new turn.

## Version 0.4 scope

The only new Gateway component registers `side` using `hermes_sdk.Plugin.command` with text arguments and mid-turn dispatch. The command describes the Portal handler. It returns a fixed hint if invoked outside the enabled composer. The panel, model requests, review and handoff stay in the Desktop plugin. A typed command remains usable in a renderer-only installation. The TUI can use its own single-question `/btw` facility.

| Intent in the latest side message | Action | Evidence to check |
| --- | --- | --- |
| Discussion, hypothetical, quoted instruction, no direction to share | Discuss | No mutation |
| Change this running task now | Steer | Same execution generation and a changed action |
| Let this finish, then do a separate task | Queue | A second submission during the first turn, then a second execution |
| Supply a fact with my next message | Context | No automatic submission, original visible message and enriched model input |
| Withdraw the pending note | Cancel | Pending state removed, next prompt unchanged |
| Explicitly ask an idle main agent to act | Start | A new admission |

Queue uses `prompt.submit` with `queued: true`. The running admission itself can appear in `pending`. Ignore only started, non-transferring rows of this running generation. Unknown, held, queued or transferring work prevents another queued delivery. A per-generation reservation covers the interval before the next queue event. Other clients can still race the check. A completed task can become idle during RPC transit. The follow-up remains a separate submission.

Context reserves one in-memory note per parent workspace. The original tab owns cancellation. Siblings see a pending status. Only the originating tab shows the note text or includes it in its model input. Closing the source tab or reloading releases it. Only a plain composer submission is eligible. The middleware skips retries that lack the composer attachments field, slash commands, attachments and previously rewritten user text. It consumes the note once and checks the socket, turn, pending work and destination before adding a quoted suffix to `text` and preserving `userText`. The public `composer.top` slot supplies a mounted runtime and stored ID via `useComposerSession`. Middleware lacks a destination ID, so attachment requires exactly one mounted composer matching both focused IDs. The host may still reject the draft or another middleware may cancel it. There is no automatic reattachment. The receipt records handoff to the composer. The host and provider can retain the API text. A quoted note is model input and cannot enforce read-only behavior.

## Model selection experiment

The read-only composer label follows the parent's `session.info` model on the same socket. If no snapshot is available, the primary chat can use `host.state.model`. A tile without a known model shows the inheritance hint. Long names truncate visually and the tooltip preserves the model ID. The label describes the selected parent model. The one-shot response contains no inference metadata to verify provider fallback.

The session-bound `llm.oneshot` request accepts no model override in Hermes 1.1.1. The [mixed-model probe](../eval/parallel-models.json) changes the test installation only. Tab A initially borrows the main session and tab B initially uses the second configured model. They swap routes for the follow-up and review. Each call on the second model borrows a hidden session and detaches in a finally block. Both tabs read and deliver through the original main session. The test adapter forwards the model requested by Hermes and checks the returned model on every call. It checks the main result and both private markers too.

The experiment demonstrates independent routing with two configured models. The release keeps all tabs on the parent route. Shipping a picker still needs reliable model discovery, explicit provider consent, cleanup after a lost create response, verification of persistence and accounting, and switching during an in-flight review. A detach acknowledgement alone cannot prove that no hidden session records remain.

## Concurrent changes

The two inference calls run independently in each tab. A missing or empty review can be retried once with the same input if the tab still owns the request and the turn remains valid. A model refusal, malformed decision or delivery error never triggers that retry.

For a single field in a running multi-tab workspace, the reviewer is asked to emit only `field = value`. The field must occur in the supplied main context and the side discussion. The new literal must occur in the side discussion. Numeric matching tolerates spacing around units. The model can still pick a wrong value that appeared earlier.

After acquiring the delivery queue slot, compare the field to those already accepted in this live session and execution generation. Normalize case, Unicode width and common separators. Identical labels and labels contained in each other conflict. A free-form update has unknown scope and conflicts with any other tab. An acknowledged update records the field and originating tab ID in the same parent record as the receipt. Only that tab may correct the field during the turn. A new generation starts with no reservations. A lost receipt blocks all tabs pending inspection. This design serializes writes within one plugin instance. Separate clients, aliases and semantically related fields can still conflict.

## Limits

Two calls to the same model can make correlated errors. Agreement covers only the action type. Model instructions and text filters cannot guarantee intent, confidentiality or resistance to misleading content. A steer does not rewind completed work. An accepted steer may arrive too late to affect a result. The [evaluation](../eval/README.md) therefore checks the subsequent model input, command, output and final answer separately.
