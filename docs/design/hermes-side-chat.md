# Side Chat design

A user can ask how a running task is going, compare alternatives, and decide later. The main chat continues during discussion. The side panel has a single composer and uses the host's message renderer, keyboard focus handling, copy control and theme. Its stop control discards a side reply locally. It sends no command to stop the main task.

## Reading the current task

The panel follows the focused connection, profile, stored conversation and live session. Drafts, messages and receipts belong to the first three. Delivery also requires the same live session, socket and execution state.

If Side Chat was enabled after opening a conversation, the initial status event may already have passed. On the first question without a current socket snapshot, the plugin requests `session.resume` with `omit_messages`. It checks the session identity and queue before delivery. A newer live event takes precedence.

Every side question requests `session.history`. During a turn Hermes can display progress before that history contains it. Side Chat also observes `message.delta` and `message.interim` on the same execution. The latest segment is kept in memory. Contiguous UTF-16 offsets prevent a duplicate chunk or a missing prefix from being spliced into the text. A complete interim message can replace its streamed segment. A new generation, idle transition or replay gap invalidates the live view. Replayed events and mismatched routes are ignored.

Only visible user and assistant text is eligible. History rows with tool identifiers, hidden flags or display kinds are skipped. Common secret patterns and reasoning tags are filtered before truncation. A live segment over 32,768 UTF-16 units is dropped. The model receives the first visible user goal, up to six recent main messages including the latest live text when available, up to six recent side messages, the last sent amendment and the current question. Each excerpt is limited to 800 UTF-16 units. The live excerpt uses the tail. A user may need to restate older decisions.

A snapshot describes the moment of the question. Progress can change during inference. When no usable main history is available, discussion remains possible and delivery is blocked.

## From conversation to action

1. A tool-free `llm.oneshot` call chooses discussion, a steer, or a new turn. The latest side question is the only source of authority. The other text is untrusted reference material.
2. Discussion ends here. A proposed action requires a second call with the same context and without the first response. It must independently agree on the action and write a self-contained amendment. Plain text responses stay in the side chat. Malformed actions, suspected secrets and detected repeats are blocked.
3. Before sending, check the route, turn identity, queue, busy state, storage and active goal. Save an unresolved marker before the network request. Never send while another receipt is uncertain.
4. For a running turn, call `session.steer` with its execution generation. For an explicit request to start a new turn while idle, use `prompt.submit` with a new submission ID and an empty, unpaused queue. Neither path uses quoted replies. The original main composer is left intact.
5. Match the receipt to the submitted text and generation or the submission and session IDs. A lost or ambiguous receipt requires the user to check the main chat. There is no automatic retry or conversion of a stale steer to a new turn.

## Limits

Two calls to the same model can make correlated errors. Agreement covers only the action type. Model instructions and text filters cannot guarantee intent, confidentiality or resistance to misleading content. A steer does not rewind completed work. An accepted steer may arrive too late to affect a result. The [evaluation](../eval/README.md) therefore checks the subsequent model input, command, output and final answer separately.
