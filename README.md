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

**Side Chat can change a running task automatically.** There is no extra send-to-main button or confirmation dialog. Two model calls must agree on the action. Both can misunderstand your intent. For discussion only, say so explicitly. Use a low-risk task first.

The main chat sees a message prefixed with `[Side Chat]`. Expand **Steer accepted** for the receipt. Check the main agent's next action and output to see whether it followed the change. An already-running tool can finish before the change takes effect. If the task is idle, explicitly ask for a new main turn to start one.

## Data and permissions

- Each question sends bounded excerpts of visible chat text, the side conversation, your question and the last amendment to the model configured in Hermes via `llm.oneshot`. A proposed action incurs a second call. Your provider's charges and data policies apply.
- The plugin reads session status, history, live assistant text and goal state via the Desktop SDK. It ignores raw tool results and private reasoning. Visible text can still contain sensitive data. The pattern filter is incomplete. Keep secrets out of both chats.
- Hermes plugin storage keeps up to 40 side messages, the input, a draft, a pending delivery marker and up to 20 receipts per conversation. A live progress buffer stays in memory. Treat local storage as sensitive. Copying an answer writes it to the clipboard.
- The side model has no tools. The main agent retains its usual tools, permissions and approval rules when it receives a steer or a new prompt. This Desktop plugin runs with renderer privileges. It adds no direct network requests, telemetry, shell commands, credential access, background service or self-updater.

Side Chat is an independent community plugin. It supports English and Chinese and requires Hermes 1.1.1 or later.
