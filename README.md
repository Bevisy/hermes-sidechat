![Side Chat — Discuss on the side. Steer the task.](assets/banner.png)

# Side Chat for Hermes

Ask a question while Hermes is working. Side Chat opens beside the main conversation, reads the latest visible progress on each question, and keeps the discussion separate. When you decide to change direction, tell it in the same chat. Ask it to adjust the running task, queue a follow-up, or add background to your next main message.

[Installation](docs/INSTALLATION.md) · [How it works](docs/design/hermes-side-chat.md) · [Evaluation](docs/eval/README.md)

![Hermes continuing an inventory task after a four-message side conversation](assets/side-chat.png)

## Try it

First enable **Side Chat** in **Hermes Market → Plugins**. The Desktop switch is separate from CLI activation. Open a connected chat in the Hermes Portal layout. Type `/side` in the main composer and press **Enter**. If the first press only completes the command, press **Enter** again. While Hermes is working, the square **Stop** button cancels the main task even if Side Chat opens too. You can also press **⌘K** on macOS or **Ctrl+K** on Windows or Linux and choose **Open Side Chat**. Type in the side panel. Enter sends a side message and Shift+Enter inserts a line break.

| You ask in Side Chat | What to expect |
| --- | --- |
| “Compare keeping 6 crates in reserve with keeping 11. Just discuss.” | Compare both options while the main task continues. |
| “Check again. Has the count changed?” | Read the current conversation and compare it with the previous answer. |
| “I like the second option, but leave the task alone.” | Keep discussing without changing the task. |
| “Apply our second option to the latest count and continue.” | Resolve “second” to 11 and steer the running task with that rule. |
| “After this count finishes, ask main to calculate the total including tomorrow’s delivery.” | **Queue** a separate follow-up. Let the current count finish unchanged. |
| “Attach the delivery size as background to my next main message. Don’t start work.” | **Context** previews the fact in the panel. Your next plain main message carries it once. |
| “Cancel that pending background note.” | Remove it before sending your main message. Check the removal notice. |

**Your wording chooses the timing.** For a change to the next step of the current task, Side Chat prefers **Steer**. “Keep going and use 11 for the remaining calculations” changes this run. “Finish this run, then calculate again with 11” requests a separate **Queue** turn. There is no extra send-to-main button or confirmation dialog. A preference, a quotation or an archived suggestion alone does not authorize delivery. Two model calls must agree before delivery. Both can misunderstand your intent. For discussion only, say so explicitly. Use a low-risk task first.

A **Steer** or **Queue** message starts with `[Side Chat]`. Expand the receipt to see the submitted text and its delivery status. A receipt confirms that Hermes received the request. Only the main agent’s later actions and output can show whether it applied the change. A queued follow-up uses Hermes’s standard queue. Side Chat blocks another queued follow-up in that generation and refuses to append to existing queued work. Hermes may combine inputs from other sources. An already-running tool can finish before the change takes effect. If the task is idle, explicitly ask for a new main turn to start one.

**Context** does not start a turn. The main chat bubble keeps your words. The model receives the extra note after them. Use one Portal composer, wait for the main task to finish, then send plain text. Commands, attachments and retries skip the note. A new execution, reconnect or ambiguous destination can invalidate it. Each main chat can have one pending note. Other side tabs see its pending status. Only the original tab previews the text. Cancel in the original tab, close it or reload to drop the pending attachment. Its text can remain in side history. The handoff notice records the composer step only. Check the main reply, especially if the host cancelled the send.

### Open with context

- Press **⌘⌥S** on macOS or **Ctrl+Alt+S** on Windows or Linux. Select a passage first to preview it as a reference. Check the reference before asking your question. Remove it when you are done.
- In the main composer, select draft text and choose **Ask Side Chat** from its context menu.
- With the full plugin enabled, type `/sid` and select **Open Side Chat in Portal** from the slash menu. You can also submit `/side` to open the panel or `/side your question` to prepare a side draft. Review it and press Enter in Side Chat. The host may leave the command in the main composer after cancelling submission. Clear it before resuming normal typing. The command requires an enabled plugin and a connected session. It does not transfer attachments.

### Work in parallel

Press **+** to open another Side Chat on the same main task. Each tab keeps its own questions, selected text, drafts and receipts. The label beside the send arrow shows the model inherited from the main chat. Hover over it for the full model ID. Change the model in the main composer to update all its side tabs. The side label is read-only. Ask about one part of a task in each tab. An ellipsis marks a busy tab and a dot marks an unread reply. You can switch tabs while replies are pending. With a tab focused, use the arrow keys, Home or End to switch. Double-click a title or press F2 to rename it.

Every tab can steer when you ask. Only the final deliveries wait for one another. Changes sent to the main chat can appear in the main context read by any tab. For parallel edits, name the field and value explicitly, for example “Set east to 17 crates.” Side Chat checks the field against the main chat and the value against the side discussion. It sends just the assignment. Within a running turn the first accepted update reserves that field for its tab. Another tab can change a different field. A matching or overlapping field, or an amendment with unclear scope, blocks a second tab and shows a warning. Resolve a conflict in the tab that sent the first change or wait for a new turn. Check the next main action. Separate updates are independent and one can succeed even if the other fails. If a receipt is lost, all tabs on that main chat block further delivery to prevent duplicates.

### Close, resume or start over

Click **×**, middle-click a side tab or press Delete on a focused tab. Choose **Archive**, **Discard** or **Cancel** for a nonempty discussion. Closing the last tab leaves a blank conversation. Closing the outer **Side Chat** panel asks about each nonempty discussion. Collapse the sidebar to keep them open.

Expand **Archives** to read, rename, resume or delete a discussion. Resume opens the saved discussion as a separate tab. Each main chat has ten local archive slots. If they are full, delete an old entry before archiving another. Reloading preserves open tabs and drafts. Closing a conversation cannot recall an amendment already sent.

## Data and permissions

- Each question sends the selected reference, if present, and bounded excerpts of visible chat text, the side conversation, your question and the last amendment to the model configured in Hermes via `llm.oneshot`. A proposed delivery incurs a second call. The originating tab can also send its pending note back to the model to interpret a cancellation. A failed or empty review can incur one additional inference while the turn is still current. Your provider's charges and data policies apply.
- The plugin reads session status, history, live assistant text and goal state via the Desktop SDK. It ignores raw tool results and private reasoning. Visible text can still contain sensitive data. The pattern filter is incomplete. Keep secrets out of both chats.
- Hermes plugin storage keeps up to 40 side messages, the input, a draft, a pending delivery marker and up to 20 receipts per conversation. Storage also holds the selected reference, conversation identifier, field reservations for the latest updated turn, names and up to ten archives per main chat. Only a resumed discussion returns to model context. A live progress buffer stays in memory. Treat local storage as sensitive. Copying an answer writes it to the clipboard.
- Desktop composer middleware sees drafts at submission to recognize `/side`. It also attaches a pending background note to an eligible submission using the host’s agent-only text field. Treat that extra text as data sent to Hermes and its provider. It can be retained even though the main bubble omits it. The shortcut reads the current text selection on invocation. The side model has no tools. The main agent retains its usual tools, permissions and approval rules when it receives a steer, queued follow-up or new prompt. The small Python entry point registers the slash menu item. Outside the enabled Portal panel it returns a usage hint and ignores the arguments. This plugin runs with renderer privileges. It adds no direct network requests, telemetry, shell commands, credential access, background service or self-updater.

Side Chat is an independent community plugin. It supports English and Chinese and requires Hermes 1.1.1 or later.
