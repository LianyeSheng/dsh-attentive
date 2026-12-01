# dsh-attentive

English | [中文](/README.zh.md)

[![](https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white)](https://github.com/deepseek-ai/deepseek-harness)

## 1. Introduction

dsh-attentive is a presence-aware notification plugin for DeepSeek Harness.

## 2. Core features

### The `notify` agent tool

The lead in an agent team, or the default model, can call the `notify` agent tool to choose the reminder's content and type:

```jsonc
{ "title": "Reindex complete", "body": "4,210 files in 38 seconds.", "level": "success", "sound": true }
```

> Because this is a tool call, the model may forget to use it; `turn/end` then fires a fallback reminder, with the current turn summary as the title and the first sentence of the model's reply as the body.

### Timely reminders

The plugin uses built-in logic to decide whether you are actively watching the session that is working. If it decides you are watching, no message reminder of any kind is triggered.

### IM notifications (optional)

IM notifications follow the same rules. This feature requires the DeepSeek Harness "Connectors" plugin, and the connector must be able to send messages; currently only Feishu is supported.

## 3. Install

### With the dsh CLI

The repository can also be installed as a git dependency of a profile. pnpm identifies a git-hosted package as `name@<resolved tarball URL>`, so approving a bare package name does not clear the build gate; the snippet resolves the branch head, approves exactly that key and then installs the same commit:

```sh
sha=$(git ls-remote https://github.com/LianyeSheng/dsh-attentive.git HEAD | cut -f1)
key="dsh-attentive@https://codeload.github.com/LianyeSheng/dsh-attentive/tar.gz/$sha"
mkdir -p ~/.dsh/profiles/web && pnpm approve-builds "$key" -C ~/.dsh/profiles/web -y
dsh plugin --profile web add "github:LianyeSheng/dsh-attentive#$sha"
```

Replace `web` with the profile you use. The approval lets the git install run the package's `prepare` build on the first try, which pnpm 10 and newer block otherwise. If pnpm still rejects the key, it prints the exact one to use — swap that in. If you would rather not grant build permission, build the checkout yourself as described below.

### From GitHub

The plugin is not distributed through npm; clone the repository from GitHub and install it locally. Requires Git, Node 22 or newer and pnpm:

```sh
git clone https://github.com/LianyeSheng/dsh-attentive.git
cd dsh-attentive
pnpm install
pnpm run build
```

Then choose "Add plugin → Local directory" on the Plugins page, or point `plugin_manager install_bundle` at the directory. `dist/` is not in git, so a checkout that skips the build has no Host half to load. After the plugin reloads, refresh the page once: `dist/client.js` attaches the heartbeat and settings panel at page load, so without a refresh there is no heartbeat and no settings panel — notifications still fire.

### Platform requirements

| Platform | Needs | Notes |
| --- | --- | --- |
| Linux | `notify-send` (libnotify), a notification daemon (mako / dunst / swaync / Quickshell) and session D-Bus; a player such as `paplay`, `pw-play`, `ffplay`, `mpv` or `aplay` for sound | The only platform with a custom notification icon and app name. |
| macOS | The built-in `osascript`, `defaults` and `afplay` | No custom notification icon; cue and text only. |
| Windows | The built-in PowerShell and .NET | No custom notification icon; Toast on Windows 10/11, tray balloon on Windows 8 and Server Core. |

The plugin declares support for `linux`, `darwin` and `win32`; DSH refuses to install it elsewhere. The Linux fallback in the code is not a support promise.

**Note: the Windows platform has not been tested.**

### Verify the install

On Linux, first confirm the notification chain itself works:

```sh
notify-send -a DSH -i dialog-information "DSH test" "Notification path works"
```

If nothing pops, the problem is the notification daemon or session D-Bus, not the plugin. `dialog-information` is a freedesktop standard icon name; if your theme lacks it, drop `-i` and the chain check still works. After installing, refresh the Web page once; the Plugins page should show the "Turn notifications" row, and its detail page should have the settings panel.

## 4. License

MIT.
