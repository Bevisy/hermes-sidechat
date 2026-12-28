![Side Chat — Discuss on the side. Steer the task.](assets/banner.png)

# Side Chat for Hermes

Ask a question while Hermes is working. Side Chat opens beside the main conversation, reads the latest visible progress on each question, and keeps the discussion separate. When you decide to change direction, tell it in the same chat. It can send a short amendment to the running task.

[Installation](docs/INSTALLATION.md) · [How it works](docs/design/hermes-side-chat.md) · [Evaluation](docs/eval/README.md)

![Hermes continuing an inventory task after a four-message side conversation](assets/side-chat.png)

## Try it

First enable **Side Chat** in **Hermes Market → Plugins**. The Desktop switch is separate from CLI activation. Open a connected chat in the Hermes Portal layout. Press **⌘K** on macOS or **Ctrl+K** on Windows or Linux and choose **Open Side Chat**. Type in the side panel. Enter sends a side message and Shift+Enter inserts a line break.

| You ask in Side Chat | What to expect |
| --- | --- |
| “Compare keeping 6 crates in reserve with keeping 11. Just discuss.” | Compare both options while the main task continues. |
| “Check again. Has the count changed?” | Read the current conversation and compare it with the previous answer. |
| “I like the second option, but leave the task alone.” | Keep discussing without changing the task. |
| “Apply our second option to the latest count and continue.” | Resolve “second” to 11 and steer the running task with that rule. |

**Side Chat can steer a running task when you ask it to apply a change.** There is no extra send-to-main button or confirmation dialog. A preference, a quotation or an archived suggestion alone does not authorize delivery. Two model calls must agree on the action. Both can misunderstand your intent. For discussion only, say so explicitly. Use a low-risk task first.

The main chat sees a message prefixed with `[Side Chat]`. Expand **Steer accepted** for the receipt. Check the main agent's next action and output to see whether it followed the change. An already-running tool can finish before the change takes effect. If the task is idle, explicitly ask for a new main turn to start one.

### Open with context

- Press **⌘⌥S** on macOS or **Ctrl+Alt+S** on Windows or Linux. Select a passage first to preview it as a reference. Check the reference before asking your question. Remove it when you are done.
- In the main composer, select draft text and choose **Ask Side Chat** from its context menu.
- With the plugin enabled in Portal, submit `/side` to open the panel or `/side your question` to prepare a side draft. Review it and press Enter in Side Chat. The host may leave the command in the main composer after cancelling submission. Clear it before resuming normal typing. The command requires an enabled plugin and a connected session. It does not transfer attachments.

### Work in parallel

Press **+** to open another Side Chat on the same main task. Each tab keeps its own questions, selected text, drafts and receipts. Ask about one part of a task in each tab. An ellipsis marks a busy tab and a dot marks an unread reply. You can switch tabs while replies are pending. With a tab focused, use the arrow keys, Home or End to switch. Double-click a title or press F2 to rename it.

Every tab can steer when you ask. Only the final deliveries wait for one another. Changes sent to the main chat can appear in the main context read by any tab. For parallel edits, name the field and value explicitly, for example “Set east to 17 crates.” Side Chat checks the field against the main chat and the value against the side discussion. It sends just the assignment. Within a running turn the first accepted update reserves that field for its tab. Another tab can change a different field. A matching or overlapping field, or an amendment with unclear scope, blocks a second tab and shows a warning. Resolve a conflict in the tab that sent the first change or wait for a new turn. Check the next main action. Separate updates are independent and one can succeed even if the other fails. If a receipt is lost, all tabs on that main chat block further delivery to prevent duplicates.

### Close, resume or start over

Click **×**, middle-click a side tab or press Delete on a focused tab. Choose **Archive**, **Discard** or **Cancel** for a nonempty discussion. Closing the last tab leaves a blank conversation. Closing the outer **Side Chat** panel asks about each nonempty discussion. Collapse the sidebar to keep them open.

Expand **Archives** to read, rename, resume or delete a discussion. Resume opens the saved discussion as a separate tab. Each main chat has ten local archive slots. If they are full, delete an old entry before archiving another. Reloading preserves open tabs and drafts. Closing a conversation cannot recall an amendment already sent.

## Data and permissions

- Each question sends the selected reference, if present, and bounded excerpts of visible chat text, the side conversation, your question and the last amendment to the model configured in Hermes via `llm.oneshot`. A proposed action incurs a second call. A failed or empty review can incur one additional inference while the turn is still current. Your provider's charges and data policies apply.
- The plugin reads session status, history, live assistant text and goal state via the Desktop SDK. It ignores raw tool results and private reasoning. Visible text can still contain sensitive data. The pattern filter is incomplete. Keep secrets out of both chats.
- Hermes plugin storage keeps up to 40 side messages, the input, a draft, a pending delivery marker and up to 20 receipts per conversation. Storage also holds the selected reference, conversation identifier, field reservations for the latest updated turn, names and up to ten archives per main chat. Only a resumed discussion returns to model context. A live progress buffer stays in memory. Treat local storage as sensitive. Copying an answer writes it to the clipboard.
- Desktop composer middleware sees drafts at submission to recognize `/side`. It passes unrelated submissions through unchanged. The shortcut reads the current text selection on invocation. The side model has no tools. The main agent retains its usual tools, permissions and approval rules when it receives a steer or a new prompt. This Desktop plugin runs with renderer privileges. It adds no direct network requests, telemetry, shell commands, credential access, background service or self-updater.

Side Chat is an independent community plugin. It supports English and Chinese and requires Hermes 1.1.1 or later.
