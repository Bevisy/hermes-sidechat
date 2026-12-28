# Install Side Chat

Use Hermes 1.1.1 or later with the Portal layout, a connected session and a configured chat model. The plugin uses the Desktop SDK and the canonical Gateway session protocol. A terminal-only session has no side panel. No extra Python or JavaScript packages are needed to run it.

## Upgrading from 0.2

Save any important drafts before upgrading. The first write converts each existing side conversation into a tab and keeps its archives. Older versions cannot read the new tab list. After reloading Desktop, open Side Chat and check for the **+** beside the tab titles.

## Install from GitHub

Review the [source](../desktop/plugin.js) and the [permission disclosure](../README.md#data-and-permissions) first. Run these commands in the profile you use for Hermes.

```sh
hermes plugins install https://github.com/Bevisy/hermes-sidechat --enable
hermes plugins show side-chat
```

For a reproducible install, copy the full 40-character commit SHA for the [release](https://github.com/Bevisy/hermes-sidechat/releases) and append `--ref COMMIT_SHA` to the install command, replacing the placeholder. A pinned install stays on that commit until you explicitly change it.

## Install from the catalog

After the catalog entry is merged and available in your Hermes version, search for **Side Chat** in Hermes Market or run the following commands. Choose one installation source.

```sh
hermes plugins search side-chat
hermes plugins install side-chat --enable
```

## Manual install for a standalone Portal Webapp

For the same single-file install used by the headless tests, download and unpack the release archive. From its root, run the following on macOS or Linux. Use the app-level Hermes home, shared by profiles. Skip this method if you already installed the package.

```sh
dir="$HOME/.hermes/desktop-plugins/side-chat"
mkdir -p "$dir" && cp -n desktop/plugin.js "$dir/plugin.js"
```

The command leaves any existing file in place. Back it up before replacing it. Choose **Reload desktop plugins** in the command palette. For a manual uninstall, move the directory outside `desktop-plugins` and reload.

## Check the panel

1. In **Hermes Market → Plugins** (or **Capabilities → Plugins**), turn on **Side Chat**. Use **Rescan** if the row is missing. A CLI install with `--enable` can still leave the Desktop component switched off. For a manual install, reload the Portal page. Open a connected conversation with a visible user message.
2. Open the command palette with **⌘K** or **Ctrl+K**, then select **Open Side Chat**. The default shortcut is **⌘⌥S** on macOS and **Ctrl+Alt+S** on Windows and Linux. You can reassign it in Hermes.
3. Ask “What is the main task? Just explain it.” Check that your main draft is intact. Try a change on a harmless running task and compare the receipt to the main chat's next action.

Try `/side` only after **Open Side Chat** is available. This command is handled by the Desktop composer plugin. It is unavailable in the terminal, in messaging integrations and when the plugin is disabled. See [opening with context and managing archives](../README.md#open-with-context).

If the command is missing, check `hermes plugins list`, the selected profile, and whether the plugin is enabled. Remove any duplicate development copy from the desktop-plugins directory after backing it up. If there is no reply, check the active connection and the model's support for structured responses.

A paused queue, active goal, changed execution, missing history or storage failure can block delivery. Read the panel notice. For **Delivery uncertain**, check the main chat before acknowledging the warning. Side Chat may retry a failed model review once. It never retries a main-chat delivery automatically. If a tab says another tab changed the same field, review the first receipt. Make any correction in that tab during the same turn. Closing or archiving a tab does not release its field. Resume the archive if needed.

## Update or remove

For an unpinned installation, run `hermes plugins update side-chat`. To move a GitHub pin, repeat the install command with `--force --ref COMMIT_SHA` and the new full SHA. Reload the client after changes.

To stop loading Side Chat, run `hermes plugins disable side-chat`. To uninstall it, run `hermes plugins remove side-chat`. Save any drafts you need first. Removing the plugin does not retract messages already submitted to the main chat. Do not rely on uninstalling to erase client storage.
