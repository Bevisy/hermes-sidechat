# Install Side Chat 0.4.1

Use **Hermes 1.1.1 or later** with the Portal layout, a connected session and a configured model. Side Chat works in Hermes Desktop and Portal Webapp. There is no terminal side panel. The full plugin includes a Desktop panel and a small Python entry point for the native `/side` suggestion. It requires no extra packages.

Review [data and permissions](../README.md#data-and-permissions) before installing. Use the profile that serves your main chat. Choose one installation source and avoid installing a second copy of the panel.

## New installation

### GitHub

For the current GitHub version, run the following in a terminal.

```sh
hermes plugins install https://github.com/Bevisy/hermes-sidechat --enable
hermes plugins show side-chat
```

To install exactly 0.4.1, use the command with the full commit SHA in the [release notes](https://github.com/Bevisy/hermes-sidechat/releases/tag/v0.4.1). Hermes expects a 40-character commit SHA for `--ref`. A Git tag or a shortened SHA will not work.

### Hermes Market

Search for **Side Chat** in **Hermes Market → Plugins**, or use the catalog from the CLI.

```sh
hermes plugins search side-chat
hermes plugins install side-chat --enable
hermes plugins show side-chat
```

Check the version before installing. The catalog tracks a reviewed revision and can lag behind GitHub. Choose the GitHub instructions above if you need this exact release and the catalog still lists an earlier version.

## Upgrade an existing installation

Save important drafts and finish pending deliveries first. Check the current source and version with `hermes plugins show side-chat`.

- **Tracked GitHub installation or catalog installation.** Run `hermes plugins update side-chat`. A tracked GitHub install follows its branch. A catalog update follows the reviewed revision.
- **Pinned GitHub installation.** Repeat the install command in the [0.4.1 release notes](https://github.com/Bevisy/hermes-sidechat/releases/tag/v0.4.1) with `--force` and the new full `--ref` value. Back up local changes before replacing a checkout.
- **Manual panel installation.** Follow the [manual installation](#manual-panel-installation) steps below. The package updater does not manage a standalone JavaScript copy.

Run `hermes plugins show side-chat` again. For this release, confirm **0.4.1** and check the Desktop switch below. Version 0.4.1 keeps the 0.4.0 Gateway entry point and storage layout. A panel reload is sufficient for the JavaScript changes.

If upgrading from 0.3, install the full package to get the native slash suggestion. If upgrading from 0.2, the first write converts the conversation to a tab and keeps its archives. Older versions cannot read the new tab list.

## Enable and verify in Portal

1. In **Hermes Market → Plugins** or **Capabilities → Plugins**, enable **Side Chat**. Select **Rescan** if the row is missing. A CLI installation with `--enable` can leave the Desktop switch off.
2. Open the command palette with **⌘K** on macOS or **Ctrl+K** on Windows or Linux. Choose **Reload desktop plugins** after an update. In a standalone Portal Webapp, reload the page.
3. Open a connected main conversation with a visible user message. Choose **Open Side Chat** in the palette, or press **⌘⌥S** on macOS or **Ctrl+Alt+S** on Windows or Linux.
4. Check the model label beside the side input. It follows the main chat. Ask “What is the main task? Just explain, do not send anything.” Check that your main draft stays intact.
5. On a low-risk running task, ask for a change. Expand the receipt and compare it with the next main action. After completion, ask whether the result satisfies the change and the original constraints.

For the slash menu, type `/sid` and choose **Open Side Chat in Portal**. Press **Enter** again if Hermes only completed the command. Use `/side your question` to prepare a side draft. Review it in the panel before pressing Enter there. **While a task runs, the square Stop button cancels it.** Use Enter or the shortcut.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| **Open Side Chat** is missing | Check the Portal layout, active profile, connected session and Desktop switch. Rescan and reload the plugin. |
| `/side` returns a usage hint | The Gateway command is available but the panel did not handle it. Enable the Desktop component. In the terminal, use `/btw <question>` for a one-off question. |
| The panel opens but the slash suggestion is missing | Check that the full package is enabled in the Gateway profile. A manual panel has no Python menu entry. |
| The reply failed or was withheld | Read the panel notice. Check the model connection for a failed request. Try a shorter question for an empty or invalid reply. For protected content, request a summary without credentials. |
| Delivery is blocked | Check for missing progress, a new execution, a paused queue, an active goal or a storage problem. If another tab changed the same field, make the correction in that tab. |
| **Delivery uncertain** | Check the main conversation before acknowledging the warning. The plugin can retry a read-only model request once. It never resends a delivery automatically. |
| A receipt appears but the result is wrong | A receipt confirms delivery. Ask for a private comparison with the final result. A tool already in progress may finish before the change takes effect. |

## Manual panel installation

For a standalone Portal Webapp that only needs the panel, download the ZIP and `SHA256SUMS` from [GitHub Releases](https://github.com/Bevisy/hermes-sidechat/releases/tag/v0.4.1). On macOS or Linux, run the following from the download directory. The destination uses the default app-level Hermes home shared by profiles.

```sh
shasum -a 256 -c SHA256SUMS &&
  unzip hermes-sidechat-0.4.1.zip &&
  mkdir -p "$HOME/.hermes/desktop-plugins/side-chat" &&
  cp -n hermes-sidechat-0.4.1/desktop/plugin.js "$HOME/.hermes/desktop-plugins/side-chat/plugin.js"
```

The copy leaves any existing file untouched. For a manual upgrade, first back up the previous standalone file and move it outside `desktop-plugins`. Keep package-managed copies under Hermes control. Reload the page and verify the panel.

## Disable, remove or roll back

Use `hermes plugins disable side-chat` to stop loading the package or `hermes plugins remove side-chat` to uninstall it. For a manual installation, move the standalone folder outside `desktop-plugins` and reload. Uninstalling does not retract messages and may leave client storage behind.

To roll back a GitHub install, save important drafts and use the previous release's full commit SHA with `--force --ref`. Reload the panel and verify the version. See [using tabs and archives](../README.md#close-resume-or-start-over) before downgrading.
